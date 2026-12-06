import { NextRequest, NextResponse } from "next/server";
import {
  DEFAULT_GAS_URL,
  DEFAULT_PRIZES,
  GOOGLE_SHEET_ID,
  KNOWN_ROOM_GIDS,
  SYSTEM_LOTTERIES_GID,
} from "@/lib/constants";
import {
  ADMIN_TOKEN_TTL_MS,
  STUDENT_TOKEN_TTL_MS,
  checkLock,
  clearFailures,
  registerFailure,
  signToken,
  verifyToken,
} from "@/lib/auth";
import {
  deriveDrawNumbers,
  evaluateTicket,
  normalizeRoom,
  normalizeTicketNumber,
} from "@/lib/lotto";
import type {
  LotteryTicket,
  LottoWinner,
  Student,
  StudentAssignment,
  Transaction,
} from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const GAS_TIMEOUT_MS = 8500;
const SHEET_CSV_TIMEOUT_MS = 4500;
const SHEET_HTML_TIMEOUT_MS = 3500;
const ROOMS_CACHE_TTL_MS = 60_000;

let cachedBack3Prize = DEFAULT_PRIZES.prize_back3;
let dynamicGidCache: Record<string, string> = { ...KNOWN_ROOM_GIDS };
let roomsCache: { data: string[]; ts: number } | null = null;

function getGasUrl(): string {
  return process.env.GOOGLE_SCRIPT_URL || DEFAULT_GAS_URL;
}

async function fetchWithManualRedirects(
  initialUrl: string,
  init: {
    method?: "GET" | "POST";
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    maxRedirects?: number;
  } = {}
): Promise<{ status: number; ok: boolean; text: string }> {
  const {
    method: initialMethod = "GET",
    headers: initialHeaders,
    body: initialBody,
    timeoutMs = GAS_TIMEOUT_MS,
    maxRedirects = 5,
  } = init;

  const deadline = Date.now() + timeoutMs;
  let url = initialUrl;
  let method = initialMethod;
  let headers = initialHeaders;
  let body = initialBody;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      const timeoutErr = new Error("TIMEOUT");
      timeoutErr.name = "TimeoutError";
      throw timeoutErr;
    }

    const res = await fetch(url, {
      method,
      headers,
      body,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(remaining),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      await res.body?.cancel().catch(() => {});
      if (!location) {
        throw new Error(`Upstream redirect (${res.status}) missing Location header`);
      }
      url = new URL(location, url).toString();
      if (res.status === 301 || res.status === 302 || res.status === 303) {
        method = "GET";
        headers = undefined;
        body = undefined;
      }
      continue;
    }

    const text = await res.text();
    return { status: res.status, ok: res.ok, text };
  }

  throw new Error("Upstream exceeded maximum redirects");
}

async function callGas(
  action: string,
  params: Record<string, unknown> = {},
  timeoutMs = GAS_TIMEOUT_MS
) {
  const { status, text } = await fetchWithManualRedirects(getGasUrl(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ action, ...params }),
    timeoutMs,
  });

  try {
    return JSON.parse(text);
  } catch {
    throw new Error(
      `Apps Script returned invalid JSON (HTTP ${status}): ${text.slice(0, 200)}`
    );
  }
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseCsv(csvText: string): string[][] {
  return csvText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map(parseCsvLine);
}

async function resolveRoomGid(room: string): Promise<string | null> {
  if (dynamicGidCache[room]) {
    return dynamicGidCache[room];
  }
  try {
    const htmlRes = await fetchWithManualRedirects(
      `https://docs.google.com/spreadsheets/d/${GOOGLE_SHEET_ID}/htmlview`,
      { timeoutMs: SHEET_HTML_TIMEOUT_MS }
    );
    if (!htmlRes.ok) return null;
    const html = htmlRes.text;
    const regex = /name:\s*"([^"]+)"[^}]+id:\s*"(\d+)"/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(html)) !== null) {
      const sheetName = match[1].replace(/\\\//g, "/");
      dynamicGidCache[sheetName] = match[2];
    }
    return dynamicGidCache[room] || null;
  } catch {
    return null;
  }
}

const SUMMARY_HEADERS = new Set([
  "40",
  "50",
  "80",
  "100",
  "grade",
  "เก็บmid30",
  "สอบmid20",
  "mid20",
  "เก็บfinal30",
  "สอบfinal20",
]);

const liveSheetCache = new Map<
  string,
  { data: { headers: string[]; rows: string[][] }; ts: number }
>();

async function fetchLiveRoomRows(room: string): Promise<{
  headers: string[];
  rows: string[][];
} | null> {
  const cached = liveSheetCache.get(room);
  if (cached && Date.now() - cached.ts < 5000) {
    return cached.data;
  }

  try {
    const gid = await resolveRoomGid(room);
    if (!gid) return null;

    const csvRes = await fetchWithManualRedirects(
      `https://docs.google.com/spreadsheets/d/${GOOGLE_SHEET_ID}/export?format=csv&gid=${gid}&t=${Date.now()}`,
      { timeoutMs: SHEET_CSV_TIMEOUT_MS }
    );
    if (!csvRes.ok) return null;

    const rows = parseCsv(csvRes.text);
    if (rows.length < 2) return null;

    const data = { headers: rows[0], rows: rows.slice(1) };
    liveSheetCache.set(room, { data, ts: Date.now() });
    return data;
  } catch {
    return cached?.data ?? null;
  }
}

function extractStudentAssignments(
  headers: string[],
  row: string[],
  baseStudent: Student
): Student {
  const nameIdx = headers.findIndex((h) => h.includes("ชื่อ"));
  const startIdx = nameIdx >= 0 ? nameIdx + 1 : 3;

  const assignments: StudentAssignment[] = [];
  let liveTotal100: string | number | undefined;
  let liveGrade: string | number | undefined;

  for (let i = startIdx; i < headers.length; i++) {
    const header = (headers[i] || "").trim();
    if (!header) continue;

    const rawVal = row[i] !== undefined ? row[i].trim() : "";
    const lower = header.toLowerCase();

    if (lower === "100") {
      liveTotal100 = rawVal;
    } else if (lower === "grade") {
      liveGrade = rawVal;
    }

    assignments.push({
      name: header,
      value: rawVal === "" ? "-" : rawVal,
      index: i,
      isSummary: SUMMARY_HEADERS.has(lower),
    });
  }

  return {
    ...baseStudent,
    scores: {
      ...baseStudent.scores,
      total100: liveTotal100 !== undefined && liveTotal100 !== "" ? liveTotal100 : baseStudent.scores?.total100 ?? "-",
      grade: liveGrade !== undefined && liveGrade !== "" ? liveGrade : baseStudent.scores?.grade ?? "-",
    },
    assignments,
    lastUpdated: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Security layer: signed tokens, PIN rate limiting, server-side admin auth
// ---------------------------------------------------------------------------

const STUDENT_ACTIONS_BY_SELF = new Set([
  "redeemPoints",
  "buyLotto",
  "getMyLotteries",
  "getMyTransactions",
]);
const ADMIN_ACTIONS = new Set([
  "updateSettings",
  "adminUpdateMoney",
  "drawLotto",
  "getAllPendingLotteries",
]);

let secretCache: { value: string; ts: number } | null = null;

async function getSecretMaterial(): Promise<string> {
  if (secretCache && Date.now() - secretCache.ts < 5 * 60 * 1000) return secretCache.value;
  const res = await callGas("getSettings", {});
  const pw = res?.data?.admin_password;
  if (!res?.success || pw === undefined || pw === null) {
    throw new Error("ไม่สามารถตรวจสอบสิทธิ์ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง");
  }
  const value = `${String(pw)}|${getGasUrl()}`;
  secretCache = { value, ts: Date.now() };
  return value;
}

function clientIp(req: NextRequest): string {
  return (
    req.headers.get("x-nf-client-connection-ip") ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

function authError(msg = "กรุณาเข้าสู่ระบบใหม่อีกครั้ง") {
  return NextResponse.json({ success: false, error: msg, code: "AUTH" }, { status: 401 });
}

function lockMessage(ms: number) {
  const min = Math.max(1, Math.ceil(ms / 60000));
  return `ลองผิดหลายครั้งเกินไป กรุณารอประมาณ ${min} นาทีแล้วลองใหม่`;
}

function sanitizeStudent<T extends Record<string, unknown> | null | undefined>(s: T): T {
  if (!s || typeof s !== "object") return s;
  // Never expose the real PIN to the browser — only whether one is set.
  return { ...s, pin: s.pin ? "1" : "" } as T;
}

interface DrawRecord {
  drawnAt: string;
  drawResult: { prize1st?: string; front3?: string; back3?: string; back2?: string };
  winners: LottoWinner[];
  totalPaid: number;
  totalCards?: number;
  totalRealCash?: number;
  rewardMode?: "cards" | "money";
}

interface SheetLotteryRow extends LotteryTicket {
  rowIndex: number;
}

interface CardWinRecord {
  rowIndex?: number;
  roundDate: string;
  room: string;
  no: number;
  ticketNumber: string;
  prizeType: string;
  prizeReward: string;
  drawnAt: string;
}

let lastDrawCache: { data: DrawRecord | null; ts: number } | null = null;
let lotteriesCsvCache: { data: SheetLotteryRow[]; ts: number } | null = null;
let recentBoughtTickets: Array<{
  room: string;
  no: number;
  name: string;
  ticketNumber: string;
  roundDate: string;
  ts: number;
}> = [];
let cardWinsCache: { data: CardWinRecord[]; ts: number } | null = null;

async function fetchAllLotteries(bypassCache = false): Promise<SheetLotteryRow[]> {
  if (!bypassCache && lotteriesCsvCache && Date.now() - lotteriesCsvCache.ts < 3000) {
    return lotteriesCsvCache.data;
  }

  const csvRes = await fetchWithManualRedirects(
    `https://docs.google.com/spreadsheets/d/${GOOGLE_SHEET_ID}/export?format=csv&gid=${SYSTEM_LOTTERIES_GID}&t=${Date.now()}`,
    { timeoutMs: 6000 }
  );
  if (!csvRes.ok) {
    throw new Error(`Failed to fetch System_Lotteries CSV (${csvRes.status})`);
  }

  const rows = parseCsv(csvRes.text);
  const dataRows = rows.length > 1 ? rows.slice(1) : [];
  const parsed: SheetLotteryRow[] = [];

  for (let i = 0; i < dataRows.length; i++) {
    const r = dataRows[i];
    const roundDate = (r[0] || "").trim();
    const room = normalizeRoom(r[1]);
    const no = parseInt((r[2] || "").trim(), 10);
    const name = (r[3] || "").trim();
    const ticketNumber = normalizeTicketNumber(r[4]);
    const status = (r[5] || "pending").trim().toLowerCase();
    const prizeWon = parseFloat(String(r[6] || "0").replace(/,/g, "")) || 0;

    if (!room || Number.isNaN(no) || !ticketNumber) continue;

    parsed.push({
      rowIndex: i,
      roundDate,
      room,
      no,
      name,
      ticketNumber,
      status,
      prizeWon,
    });
  }

  lotteriesCsvCache = { data: parsed, ts: Date.now() };
  return parsed;
}

async function fetchCardWins(bypassCache = false): Promise<CardWinRecord[]> {
  if (!bypassCache && cardWinsCache && Date.now() - cardWinsCache.ts < 30_000) {
    return cardWinsCache.data;
  }
  try {
    const res = await callGas("getSettings", {}, 5000);
    if (res?.success && res.data) {
      const rawLastDraw = res.data.last_draw;
      if (typeof rawLastDraw === "string" && rawLastDraw.trim().startsWith("{")) {
        try {
          lastDrawCache = {
            data: JSON.parse(rawLastDraw) as DrawRecord,
            ts: Date.now(),
          };
        } catch {
          // ignore malformed JSON
        }
      }
      const rawWins = res.data.lotto_card_wins;
      if (typeof rawWins === "string" && rawWins.trim().startsWith("[")) {
        const parsed = JSON.parse(rawWins) as CardWinRecord[];
        cardWinsCache = { data: Array.isArray(parsed) ? parsed : [], ts: Date.now() };
        return cardWinsCache.data;
      }
    }
  } catch (err) {
    console.error("fetchCardWins failed (non-fatal):", err);
  }
  return cardWinsCache?.data ?? [];
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action, ...params } = body || {};

    if (!action || typeof action !== "string") {
      return NextResponse.json(
        { success: false, error: "Missing action" },
        { status: 400 }
      );
    }

    const ip = clientIp(req);

    // ---- Admin login (server-side password check, returns signed token) ----
    if (action === "adminLogin") {
      const ipKey = `admin:${ip}`;
      const locked = checkLock(ipKey);
      if (locked) {
        return NextResponse.json(
          { success: false, error: lockMessage(locked) },
          { status: 429 }
        );
      }
      const settingsRes = await callGas("getSettings", {});
      const real = settingsRes?.data?.admin_password;
      const given = String(params.password ?? "");
      if (!settingsRes?.success || real === undefined || real === null) {
        return NextResponse.json(
          { success: false, error: "ไม่สามารถตรวจสอบรหัสผ่านได้ในขณะนี้" },
          { status: 502 }
        );
      }
      if (!given || given !== String(real)) {
        registerFailure(ipKey, 5, 10 * 60 * 1000);
        return NextResponse.json({ success: true, data: false });
      }
      clearFailures(ipKey);
      const material = `${String(real)}|${getGasUrl()}`;
      secretCache = { value: material, ts: Date.now() };
      const token = signToken(
        { t: "admin", exp: Date.now() + ADMIN_TOKEN_TTL_MS },
        material
      );
      return NextResponse.json({ success: true, data: true, token });
    }

    // ---- Resolve caller identity from tokens (if any) ----
    const studentTokenRaw = req.headers.get("x-student-token");
    const adminTokenRaw = req.headers.get("x-admin-token");
    let studentAuth: { room: string; no: number } | null = null;
    let isAdmin = false;
    const needsAuthCheck =
      ADMIN_ACTIONS.has(action) ||
      STUDENT_ACTIONS_BY_SELF.has(action) ||
      action === "transfer" ||
      action === "getSettings";
    if (needsAuthCheck && (studentTokenRaw || adminTokenRaw)) {
      const material = await getSecretMaterial();
      const a = verifyToken(adminTokenRaw, material);
      if (a?.t === "admin") isAdmin = true;
      const s = verifyToken(studentTokenRaw, material);
      if (s?.t === "student") studentAuth = { room: s.room, no: s.no };
    }

    if (ADMIN_ACTIONS.has(action) && !isAdmin) {
      return authError("ต้องเข้าสู่ระบบผู้ดูแลก่อน");
    }

    if (STUDENT_ACTIONS_BY_SELF.has(action)) {
      if (
        !studentAuth ||
        studentAuth.room !== String(params.room) ||
        studentAuth.no !== Number(params.no)
      ) {
        return authError();
      }
    }

    if (action === "transfer") {
      if (
        !studentAuth ||
        studentAuth.room !== String(params.fromRoom) ||
        studentAuth.no !== Number(params.fromNo)
      ) {
        return authError();
      }
    }

    // ---- verifyPin: rate limit + issue persistent student token ----
    if (action === "verifyPin") {
      const room = String(params.room || "");
      const no = Number(params.no);
      const keyStudent = `pin:${room}:${no}`;
      const keyIp = `pinip:${ip}`;
      const locked = Math.max(checkLock(keyStudent), checkLock(keyIp));
      if (locked) {
        return NextResponse.json(
          { success: false, error: lockMessage(locked) },
          { status: 429 }
        );
      }
      const gasRes = await callGas("verifyPin", params);
      if (gasRes?.success && gasRes.data === true) {
        clearFailures(keyStudent);
        const material = await getSecretMaterial();
        const token = signToken(
          { t: "student", room, no, exp: Date.now() + STUDENT_TOKEN_TTL_MS },
          material
        );
        return NextResponse.json({ ...gasRes, token });
      }
      if (gasRes?.success) {
        registerFailure(keyStudent, 5, 5 * 60 * 1000);
        registerFailure(keyIp, 30, 5 * 60 * 1000);
      }
      return NextResponse.json(gasRes);
    }

    // ---- setPin: only allowed when no PIN exists yet ----
    if (action === "setPin") {
      const room = String(params.room || "");
      const no = Number(params.no);
      const existing = await callGas("getStudent", { room, no });
      if (existing?.success && existing.data?.pin) {
        return NextResponse.json({
          success: false,
          error: "บัญชีนี้ตั้งรหัส PIN แล้ว หากลืมรหัสกรุณาแจ้งครูเพื่อรีเซ็ต",
        });
      }
      const gasRes = await callGas("setPin", params);
      if (gasRes?.success && gasRes.data === true) {
        const material = await getSecretMaterial();
        const token = signToken(
          { t: "student", room, no, exp: Date.now() + STUDENT_TOKEN_TTL_MS },
          material
        );
        return NextResponse.json({ ...gasRes, token });
      }
      return NextResponse.json(gasRes);
    }

    // ---- getStudents: hide PINs ----
    if (action === "getStudents") {
      const gasRes = await callGas("getStudents", params);
      if (gasRes?.success && Array.isArray(gasRes.data)) {
        gasRes.data = gasRes.data.map((s: Record<string, unknown>) => sanitizeStudent(s));
      }
      return NextResponse.json(gasRes);
    }

    // ---- getLastDraw: latest lotto result visible to everyone ----
    if (action === "getLastDraw") {
      if (lastDrawCache && Date.now() - lastDrawCache.ts < 30_000) {
        return NextResponse.json({ success: true, data: lastDrawCache.data });
      }
      try {
        const res = await callGas("getSettings", {});
        const raw = res?.data?.last_draw;
        if (typeof raw === "string" && raw.trim().startsWith("{")) {
          const parsed = JSON.parse(raw) as DrawRecord;
          lastDrawCache = { data: parsed, ts: Date.now() };
          return NextResponse.json({ success: true, data: parsed });
        }
        lastDrawCache = { data: null, ts: Date.now() };
      } catch (err) {
        console.error("getLastDraw failed:", err);
        if (lastDrawCache) {
          return NextResponse.json({ success: true, data: lastDrawCache.data });
        }
      }
      return NextResponse.json({ success: true, data: null });
    }

    // Handle getRooms: cache for 60s and fall back to known rooms if GAS is slow/unavailable
    if (action === "getRooms") {
      if (roomsCache && Date.now() - roomsCache.ts < ROOMS_CACHE_TTL_MS) {
        return NextResponse.json({ success: true, data: roomsCache.data });
      }
      try {
        const gasRes = await callGas("getRooms", params, 6500);
        if (gasRes?.success && Array.isArray(gasRes.data) && gasRes.data.length > 0) {
          roomsCache = { data: gasRes.data, ts: Date.now() };
          return NextResponse.json(gasRes);
        }
        return NextResponse.json({
          success: true,
          data: roomsCache?.data ?? Object.keys(KNOWN_ROOM_GIDS),
        });
      } catch (err) {
        console.error("getRooms failed, using fallback rooms:", err);
        return NextResponse.json({
          success: true,
          data: roomsCache?.data ?? Object.keys(KNOWN_ROOM_GIDS),
        });
      }
    }

    // Handle getSettings: ensure prize_back3 is always included
    if (action === "getSettings") {
      const gasRes = await callGas("getSettings", params);
      if (gasRes?.success && gasRes.data) {
        if (gasRes.data.prize_back3 === undefined || gasRes.data.prize_back3 === null) {
          gasRes.data.prize_back3 = cachedBack3Prize;
        } else {
          cachedBack3Prize = Number(gasRes.data.prize_back3) || DEFAULT_PRIZES.prize_back3;
        }
        if (!isAdmin) delete gasRes.data.admin_password;
      }
      return NextResponse.json(gasRes);
    }

    // Handle updateSettings: cache prize_back3 locally as fallback and forward to Apps Script
    if (action === "updateSettings") {
      const updates = (params.updates || {}) as Record<string, unknown>;
      if (updates.prize_back3 !== undefined) {
        cachedBack3Prize = Number(updates.prize_back3) || DEFAULT_PRIZES.prize_back3;
      }
      const gasRes = await callGas("updateSettings", params);
      return NextResponse.json(gasRes);
    }

    // Handle getStudent: enrich with live real-time assignment columns from Google Sheet CSV
    if (action === "getStudent") {
      const room = String(params.room || "");
      const no = Number(params.no);
      const [gasRes, liveSheet] = await Promise.all([
        callGas("getStudent", params),
        room ? fetchLiveRoomRows(room) : Promise.resolve(null),
      ]);

      if (gasRes?.success && gasRes.data && liveSheet) {
        const noIdx = liveSheet.headers.findIndex((h) => h.toLowerCase().includes("no"));
        const colNo = noIdx >= 0 ? noIdx : 1;
        const matchedRow = liveSheet.rows.find((r) => parseInt(r[colNo], 10) === no);
        if (matchedRow) {
          gasRes.data = extractStudentAssignments(
            liveSheet.headers,
            matchedRow,
            gasRes.data as Student
          );
        }
      }
      if (gasRes?.success && gasRes.data) gasRes.data = sanitizeStudent(gasRes.data);
      return NextResponse.json(gasRes);
    }

    // Handle buyLotto: normalize 6-digit ticket and keep recent buffer so UI shows immediately
    if (action === "buyLotto") {
      const ticketNumber = normalizeTicketNumber(params.ticketNumber);
      if (ticketNumber.length !== 6) {
        return NextResponse.json(
          { success: false, error: "กรุณากรอกเลขสลาก 6 หลัก" },
          { status: 400 }
        );
      }

      const gasRes = await callGas("buyLotto", { ...params, ticketNumber });
      if (gasRes?.success && gasRes?.data?.success !== false) {
        lotteriesCsvCache = null;
        const now = Date.now();
        recentBoughtTickets = recentBoughtTickets.filter((b) => now - b.ts < 15_000);
        recentBoughtTickets.push({
          room: String(params.room || "").trim(),
          no: Number(params.no),
          name: "",
          ticketNumber,
          roundDate: new Date().toISOString().slice(0, 8) + "01",
          ts: now,
        });
      }
      return NextResponse.json(gasRes);
    }

    // Handle getMyLotteries: read System_Lotteries via CSV so Date-coerced rooms (6/2, 6/5...) & leading-zero tickets match reliably
    if (action === "getMyLotteries") {
      const room = String(params.room || "").trim();
      const no = Number(params.no);

      let allRows: SheetLotteryRow[] | null = null;
      let cardWins: CardWinRecord[] = [];
      try {
        const [rowsRes, winsRes] = await Promise.all([
          fetchAllLotteries(false),
          fetchCardWins(false),
        ]);
        allRows = rowsRes;
        cardWins = winsRes;
      } catch (err) {
        console.error("CSV fetchAllLotteries failed, checking cache/GAS fallback:", err);
        if (lotteriesCsvCache) {
          allRows = lotteriesCsvCache.data;
          cardWins = cardWinsCache?.data ?? [];
        }
      }

      if (!allRows) {
        const gasRes = await callGas("getMyLotteries", params);
        if (gasRes?.success && Array.isArray(gasRes.data)) {
          gasRes.data = gasRes.data.map((t: Record<string, unknown>) => ({
            ...t,
            room: normalizeRoom(t.room),
            ticketNumber: normalizeTicketNumber(t.ticketNumber ?? t.ticket_number),
            no: Number(t.no),
            prizeWon: Number(t.prizeWon ?? t.prize_won ?? 0) || 0,
          }));
        }
        return NextResponse.json(gasRes);
      }

      const myRows = allRows.filter((r) => r.room === room && r.no === no);

      const now = Date.now();
      recentBoughtTickets = recentBoughtTickets.filter((b) => now - b.ts < 15_000);
      const myRecent = recentBoughtTickets.filter((b) => b.room === room && b.no === no);
      if (myRecent.length > 0) {
        const csvPendingCounts = new Map<string, number>();
        for (const r of myRows) {
          if (r.status === "pending") {
            csvPendingCounts.set(r.ticketNumber, (csvPendingCounts.get(r.ticketNumber) || 0) + 1);
          }
        }
        const recentCounts = new Map<string, number>();
        for (const b of myRecent) {
          const seenRecent = (recentCounts.get(b.ticketNumber) || 0) + 1;
          recentCounts.set(b.ticketNumber, seenRecent);
          const inCsv = csvPendingCounts.get(b.ticketNumber) || 0;
          if (seenRecent > inCsv) {
            myRows.push({
              rowIndex: -1,
              roundDate: b.roundDate,
              room: b.room,
              no: b.no,
              name: b.name,
              ticketNumber: b.ticketNumber,
              status: "pending",
              prizeWon: 0,
            });
          }
        }
      }

      const result: LotteryTicket[] = myRows.map((r) => {
        const { rowIndex, ...ticket } = r;
        if (ticket.status !== "pending") {
          const exactMatch =
            rowIndex >= 0
              ? cardWins.find(
                  (w) =>
                    w.rowIndex === rowIndex &&
                    w.room === ticket.room &&
                    Number(w.no) === Number(ticket.no) &&
                    w.ticketNumber === ticket.ticketNumber
                )
              : undefined;
          const fallbackMatch =
            exactMatch ??
            cardWins.find(
              (w) =>
                w.roundDate === ticket.roundDate &&
                w.room === ticket.room &&
                Number(w.no) === Number(ticket.no) &&
                w.ticketNumber === ticket.ticketNumber
            );
          if (fallbackMatch) {
            return {
              ...ticket,
              prizeType: fallbackMatch.prizeType,
              prizeReward: fallbackMatch.prizeReward,
            };
          }
        }
        return ticket;
      });

      result.reverse();
      return NextResponse.json({ success: true, data: result });
    }

    // Handle getAllPendingLotteries: read fresh CSV so admin count matches all rooms (including 6/2, 6/5...)
    if (action === "getAllPendingLotteries") {
      try {
        const allRows = await fetchAllLotteries(true);
        const pending: LotteryTicket[] = allRows
          .filter((r) => r.status === "pending")
          .map((r) => {
            const { rowIndex: _rowIndex, ...ticket } = r;
            void _rowIndex;
            return ticket;
          });
        return NextResponse.json({ success: true, data: pending });
      } catch (err) {
        console.error("getAllPendingLotteries CSV failed, falling back to GAS:", err);
        const gasRes = await callGas("getAllPendingLotteries", params);
        if (gasRes?.success && Array.isArray(gasRes.data)) {
          gasRes.data = gasRes.data.map((t: Record<string, unknown>) => ({
            ...t,
            room: normalizeRoom(t.room),
            ticketNumber: normalizeTicketNumber(t.ticketNumber ?? t.ticket_number),
            no: Number(t.no),
            prizeWon: Number(t.prizeWon ?? t.prize_won ?? 0) || 0,
          }));
        }
        return NextResponse.json(gasRes);
      }
    }

    // Handle getMyTransactions: filter transfer_out/transfer_in to the student's actual side
    if (action === "getMyTransactions") {
      const gasRes = await callGas("getMyTransactions", params);
      if (gasRes?.success && Array.isArray(gasRes.data)) {
        const me = `${String(params.room || "").trim()}#${Number(params.no)}`;
        gasRes.data = gasRes.data.filter((tx: Transaction) => {
          if (tx.type === "transfer_out") return String(tx.fromRoomNo || "").trim() === me;
          if (tx.type === "transfer_in") return String(tx.toRoomNo || "").trim() === me;
          return true;
        });
      }
      return NextResponse.json(gasRes);
    }

    // Handle drawLotto: single 6-digit winning number checks all 4 criteria & awards KruSim cards (no web money)
    if (action === "drawLotto") {
      const drawInput = (params.drawResult || {}) as {
        prize1st?: string;
        front3?: string;
        back3?: string;
        back2?: string;
      };
      const winning6 = normalizeTicketNumber(drawInput.prize1st);
      if (winning6.length !== 6) {
        return NextResponse.json(
          { success: false, error: "กรุณาระบุเลขรางวัล 6 หลักให้ถูกต้อง" },
          { status: 400 }
        );
      }

      const derived = deriveDrawNumbers(winning6);

      // Always fetch fresh pending tickets (never cached)
      let pendingTickets: Array<LotteryTicket & { rowIndex?: number }> | null = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const allRows = await fetchAllLotteries(true);
          pendingTickets = allRows.filter((r) => r.status === "pending");
          break;
        } catch (err) {
          console.error(`drawLotto CSV fetch attempt ${attempt} failed:`, err);
          if (attempt < 2) await new Promise((r) => setTimeout(r, 400));
        }
      }

      if (!pendingTickets) {
        try {
          const pendingRes = await callGas("getAllPendingLotteries", {});
          if (pendingRes?.success && Array.isArray(pendingRes.data)) {
            pendingTickets = pendingRes.data
              .map((t: Record<string, unknown>) => ({
                roundDate: String(t.roundDate ?? t.round_date ?? ""),
                room: normalizeRoom(t.room),
                no: Number(t.no),
                name: String(t.name ?? ""),
                ticketNumber: normalizeTicketNumber(t.ticketNumber ?? t.ticket_number),
                status: String(t.status ?? "pending").trim().toLowerCase(),
                prizeWon: Number(t.prizeWon ?? t.prize_won ?? 0) || 0,
              }))
              .filter(
                (t: LotteryTicket) =>
                  t.status === "pending" && t.ticketNumber.length === 6
              );
          }
        } catch (err) {
          console.error("drawLotto fallback getAllPendingLotteries failed:", err);
        }
      }

      if (!pendingTickets) {
        return NextResponse.json(
          {
            success: false,
            error: "ไม่สามารถดึงรายการสลากรอตรวจได้ กรุณาลองใหม่อีกครั้ง",
          },
          { status: 502 }
        );
      }

      const drawnAt = new Date().toISOString();
      const winners: LottoWinner[] = [];
      const newWinRecords: CardWinRecord[] = [];
      let totalCards = 0;
      let totalRealCash = 0;

      for (const ticket of pendingTickets) {
        const prize = evaluateTicket(ticket.ticketNumber, winning6);
        if (!prize) continue;

        totalCards += prize.cardsCount;
        totalRealCash += prize.realCashAmount;

        winners.push({
          room: ticket.room,
          no: ticket.no,
          name: ticket.name,
          ticketNumber: ticket.ticketNumber,
          prizeType: prize.prizeType,
          prizeAmount: 0,
          prizeReward: prize.prizeReward,
          cardsCount: prize.cardsCount,
          realCashAmount: prize.realCashAmount,
        });

        newWinRecords.push({
          rowIndex: ticket.rowIndex,
          roundDate: ticket.roundDate,
          room: ticket.room,
          no: ticket.no,
          ticketNumber: ticket.ticketNumber,
          prizeType: prize.prizeType,
          prizeReward: prize.prizeReward,
          drawnAt,
        });
      }

      // Mark all pending tickets as checked in Google Sheet WITHOUT transferring web money
      const gasRes = await callGas("drawLotto", {
        drawResult: { prize1st: "------", front3: "---", back3: "---", back2: "--" },
      });
      if (!gasRes?.success) {
        return NextResponse.json(gasRes, { status: 502 });
      }

      lotteriesCsvCache = null;
      recentBoughtTickets = [];

      const record: DrawRecord = {
        drawnAt,
        drawResult: derived,
        winners,
        totalPaid: 0,
        totalCards,
        totalRealCash,
        rewardMode: "cards",
      };
      lastDrawCache = { data: record, ts: Date.now() };

      try {
        const existingWins = await fetchCardWins(true);
        const mergedWins = [...newWinRecords, ...existingWins].slice(0, 150);
        cardWinsCache = { data: mergedWins, ts: Date.now() };
        await callGas(
          "updateSettings",
          {
            updates: {
              last_draw: JSON.stringify(record),
              lotto_card_wins: JSON.stringify(mergedWins),
            },
          },
          6000
        );
      } catch (err) {
        console.error("Failed to persist last_draw / lotto_card_wins (non-fatal):", err);
      }

      return NextResponse.json({
        success: true,
        data: {
          winners,
          totalPaid: 0,
          totalCards,
          totalRealCash,
          drawResult: derived,
        },
      });
    }

    // All other actions pass straight through to Apps Script unchanged
    const gasRes = await callGas(action, params);
    return NextResponse.json(gasRes);
  } catch (err) {
    console.error("API /api/sheet error:", err);
    const isTimeout =
      err instanceof Error &&
      (err.name === "TimeoutError" ||
        err.name === "AbortError" ||
        err.message === "TIMEOUT");
    return NextResponse.json(
      {
        success: false,
        error: isTimeout
          ? "การเชื่อมต่อกับระบบฐานข้อมูลใช้เวลานานเกินกำหนด กรุณาลองใหม่อีกครั้ง"
          : err instanceof Error
            ? err.message
            : "เกิดข้อผิดพลาดในการเชื่อมต่อระบบ",
      },
      { status: isTimeout ? 504 : 500 }
    );
  }
}
