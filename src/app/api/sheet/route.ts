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
export const maxDuration = 30;

const GAS_TIMEOUT_MS = 8500;
const SHEET_CSV_TIMEOUT_MS = 4500;
const SHEET_HTML_TIMEOUT_MS = 3500;
const ROOMS_CACHE_TTL_MS = 60_000;

let cachedBack3Prize = DEFAULT_PRIZES.prize_back3;
let dynamicGidCache: Record<string, string> | null = null;
let dynamicGidSheetId = "";
let dynamicGidFetchTs = 0;
let roomsCache: { data: string[]; ts: number } | null = null;

function getGasUrl(): string {
  return process.env.GOOGLE_SCRIPT_URL?.trim() || DEFAULT_GAS_URL;
}

function getSheetId(): string {
  const raw = (process.env.GOOGLE_SHEET_ID || "").trim();
  if (!raw) return GOOGLE_SHEET_ID;
  const match = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : raw;
}

function isDefaultSheet(): boolean {
  return getSheetId() === GOOGLE_SHEET_ID;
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

function ensureGidCache(sheetId: string): Record<string, string> {
  if (dynamicGidCache && dynamicGidSheetId === sheetId) {
    return dynamicGidCache;
  }
  dynamicGidSheetId = sheetId;
  dynamicGidFetchTs = 0;
  dynamicGidCache = sheetId === GOOGLE_SHEET_ID ? { ...KNOWN_ROOM_GIDS } : {};
  return dynamicGidCache;
}

function findTabGidInMap(cache: Record<string, string>, tabName: string): string | null {
  if (cache[tabName]) return cache[tabName];
  const targetNorm = normalizeRoom(tabName)
    .replace(/[\/\\]/g, "-")
    .replace(/\s+/g, "")
    .toLowerCase();
  for (const [key, gid] of Object.entries(cache)) {
    const keyNorm = normalizeRoom(key)
      .replace(/[\/\\]/g, "-")
      .replace(/\s+/g, "")
      .toLowerCase();
    if (keyNorm === targetNorm) return gid;
  }
  return null;
}

async function refreshTabGids(sheetId: string): Promise<Record<string, string>> {
  const cache = ensureGidCache(sheetId);
  if (Date.now() - dynamicGidFetchTs < 60_000 && Object.keys(cache).length > 0) {
    return cache;
  }
  try {
    const htmlRes = await fetchWithManualRedirects(
      `https://docs.google.com/spreadsheets/d/${sheetId}/htmlview`,
      { timeoutMs: SHEET_HTML_TIMEOUT_MS }
    );
    if (!htmlRes.ok) return cache;
    const html = htmlRes.text;
    const regex = /name:\s*"([^"]+)"[^}]+id:\s*"(\d+)"/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(html)) !== null) {
      const sheetName = match[1].replace(/\\\//g, "/");
      cache[sheetName] = match[2];
    }
    dynamicGidFetchTs = Date.now();
  } catch {
    /* ignore */
  }
  return cache;
}

async function resolveTabGid(tabName: string): Promise<string | null> {
  const sheetId = getSheetId();
  const cache = ensureGidCache(sheetId);
  const direct = findTabGidInMap(cache, tabName);
  if (direct) return direct;

  const refreshed = await refreshTabGids(sheetId);
  return findTabGidInMap(refreshed, tabName);
}

async function resolveRoomGid(room: string): Promise<string | null> {
  return resolveTabGid(room);
}

async function getLotteriesGid(): Promise<string | null> {
  const envGid = (process.env.SYSTEM_LOTTERIES_GID || "").trim();
  if (envGid) return envGid;
  if (isDefaultSheet()) return SYSTEM_LOTTERIES_GID;
  return resolveTabGid("System_Lotteries");
}

function getFallbackRooms(): string[] {
  if (roomsCache?.data && roomsCache.data.length > 0) {
    return roomsCache.data;
  }
  const sheetId = getSheetId();
  const cache = ensureGidCache(sheetId);
  const discovered = Object.keys(cache).filter((name) => !name.startsWith("System_"));
  if (discovered.length > 0) return discovered;
  return isDefaultSheet() ? Object.keys(KNOWN_ROOM_GIDS) : [];
}

const SUMMARY_HEADERS = new Set([
  "40",
  "50",
  "80",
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
      `https://docs.google.com/spreadsheets/d/${getSheetId()}/export?format=csv&gid=${gid}&t=${Date.now()}`,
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
      continue;
    }
    if (lower === "grade") {
      liveGrade = rawVal;
      continue;
    }

    assignments.push({
      name: header,
      value: rawVal === "" ? "-" : rawVal,
      index: i,
      isSummary: SUMMARY_HEADERS.has(lower),
    });
  }

  const baseTotal = baseStudent.scores?.total100;
  const baseGrade = baseStudent.scores?.grade;

  return {
    ...baseStudent,
    scores: {
      ...baseStudent.scores,
      total100:
        liveTotal100 !== undefined && liveTotal100 !== ""
          ? liveTotal100
          : baseTotal !== undefined && baseTotal !== ""
            ? baseTotal
            : "-",
      grade:
        liveGrade !== undefined && liveGrade !== ""
          ? liveGrade
          : baseGrade !== undefined && baseGrade !== ""
            ? baseGrade
            : "-",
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
  room?: string;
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

interface SystemSettingsBundle {
  lastDraw: DrawRecord | null;
  lastDrawsByRoom: Record<string, DrawRecord>;
  cardWins: CardWinRecord[];
  roomWatermarks: Record<string, number>;
}

const EMPTY_SETTINGS_BUNDLE: SystemSettingsBundle = {
  lastDraw: null,
  lastDrawsByRoom: {},
  cardWins: [],
  roomWatermarks: {},
};

let systemSettingsCache: { data: SystemSettingsBundle; ts: number } | null = null;
let lotteriesCsvCache: { data: SheetLotteryRow[]; ts: number } | null = null;
let recentBoughtTickets: Array<{
  room: string;
  no: number;
  name: string;
  ticketNumber: string;
  roundDate: string;
  ts: number;
}> = [];

async function fetchAllLotteries(bypassCache = false): Promise<SheetLotteryRow[]> {
  if (!bypassCache && lotteriesCsvCache && Date.now() - lotteriesCsvCache.ts < 3000) {
    return lotteriesCsvCache.data;
  }

  const sheetId = getSheetId();
  const lotteriesGid = await getLotteriesGid();
  if (!lotteriesGid) {
    throw new Error("ไม่พบแท็บ System_Lotteries ใน Google Sheets");
  }

  const csvRes = await fetchWithManualRedirects(
    `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${lotteriesGid}&t=${Date.now()}`,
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

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    return fallback;
  }
}

async function fetchSystemSettings(bypassCache = false): Promise<SystemSettingsBundle> {
  if (!bypassCache && systemSettingsCache && Date.now() - systemSettingsCache.ts < 30_000) {
    return systemSettingsCache.data;
  }
  try {
    const res = await callGas("getSettings", {}, 5500);
    if (res?.success && res.data) {
      const d = res.data as Record<string, unknown>;
      if (d.admin_password !== undefined && d.admin_password !== null) {
        secretCache = { value: `${String(d.admin_password)}|${getGasUrl()}`, ts: Date.now() };
      }

      const lastDraw = safeJsonParse<DrawRecord | null>(d.last_draw, null);
      const rawByRoom = safeJsonParse<Record<string, DrawRecord>>(d.last_draws_by_room, {});
      const lastDrawsByRoom =
        rawByRoom && typeof rawByRoom === "object" && !Array.isArray(rawByRoom) ? rawByRoom : {};
      const rawWins = safeJsonParse<CardWinRecord[]>(d.lotto_card_wins, []);
      const cardWins = Array.isArray(rawWins) ? rawWins : [];
      const rawWm = safeJsonParse<Record<string, number>>(d.lotto_room_watermarks, {});
      const roomWatermarks =
        rawWm && typeof rawWm === "object" && !Array.isArray(rawWm) ? rawWm : {};

      const bundle: SystemSettingsBundle = {
        lastDraw,
        lastDrawsByRoom,
        cardWins,
        roomWatermarks,
      };
      systemSettingsCache = { data: bundle, ts: Date.now() };
      return bundle;
    }
  } catch (err) {
    console.error("fetchSystemSettings failed (non-fatal):", err);
  }
  return systemSettingsCache?.data ?? EMPTY_SETTINGS_BUNDLE;
}

function getEffectiveStatus(
  row: SheetLotteryRow,
  maxRowIndex: number,
  watermarks: Record<string, number>
): "pending" | "checked" {
  if (row.status !== "pending") return "checked";
  const wm = watermarks[row.room];
  if (
    row.rowIndex >= 0 &&
    typeof wm === "number" &&
    wm >= 0 &&
    wm <= maxRowIndex &&
    row.rowIndex <= wm
  ) {
    return "checked";
  }
  return "pending";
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
      const fromRoom = String(params.fromRoom || "").trim();
      const toRoom = String(params.toRoom || "").trim();
      const fromNo = Number(params.fromNo);
      const toNo = Number(params.toNo);
      const amount = Number(params.amount);

      if (fromRoom === toRoom && fromNo === toNo) {
        return NextResponse.json(
          { success: false, error: "ไม่สามารถโอนเงินให้ตัวเองได้" },
          { status: 400 }
        );
      }
      if (!Number.isInteger(amount) || amount < 2) {
        return NextResponse.json(
          {
            success: false,
            error: "จำนวนเงินโอนขั้นต่ำ 2 บาท (หลังหักภาษี 50% เพื่อนจะได้รับอย่างน้อย 1 บาท)",
          },
          { status: 400 }
        );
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

    // ---- getStudents: hide PINs & merge live CSV 100/GRADE scores ----
    if (action === "getStudents") {
      const room = String(params.room || "").trim();
      const [gasRes, liveSheet] = await Promise.all([
        callGas("getStudents", params),
        room ? fetchLiveRoomRows(room) : Promise.resolve(null),
      ]);

      if (gasRes?.success && Array.isArray(gasRes.data)) {
        const rowByNo = new Map<number, string[]>();
        let totalIdx = -1;
        let gradeIdx = -1;

        if (liveSheet) {
          const noIdx = liveSheet.headers.findIndex((h) => h.toLowerCase().includes("no"));
          const colNo = noIdx >= 0 ? noIdx : 1;
          const nameIdx = liveSheet.headers.findIndex((h) => h.includes("ชื่อ"));
          const startIdx = nameIdx >= 0 ? nameIdx + 1 : 3;

          totalIdx = liveSheet.headers.findIndex(
            (h, idx) => idx >= startIdx && h.trim().toLowerCase() === "100"
          );
          gradeIdx = liveSheet.headers.findIndex(
            (h, idx) => idx >= startIdx && h.trim().toLowerCase() === "grade"
          );

          for (const r of liveSheet.rows) {
            const parsedNo = parseInt(r[colNo], 10);
            if (!Number.isNaN(parsedNo)) {
              rowByNo.set(parsedNo, r);
            }
          }
        }

        gasRes.data = gasRes.data.map((rawStudent: Record<string, unknown>) => {
          const baseScores =
            rawStudent.scores && typeof rawStudent.scores === "object"
              ? (rawStudent.scores as Record<string, unknown>)
              : {};
          const row = rowByNo.get(Number(rawStudent.no));
          const liveTotal =
            totalIdx >= 0 && row && row[totalIdx] !== undefined ? row[totalIdx].trim() : undefined;
          const liveGrade =
            gradeIdx >= 0 && row && row[gradeIdx] !== undefined ? row[gradeIdx].trim() : undefined;
          const baseTotal = baseScores.total100;
          const baseGrade = baseScores.grade;

          const total100 =
            liveTotal !== undefined && liveTotal !== ""
              ? liveTotal
              : baseTotal !== undefined && baseTotal !== ""
                ? baseTotal
                : "-";
          const grade =
            liveGrade !== undefined && liveGrade !== ""
              ? liveGrade
              : baseGrade !== undefined && baseGrade !== ""
                ? baseGrade
                : "-";

          return sanitizeStudent({
            ...rawStudent,
            scores: {
              ...baseScores,
              total100,
              grade,
            },
          });
        });
      }
      return NextResponse.json(gasRes);
    }

    // ---- getLastDraw: latest lotto result (per-room when room provided; ignore legacy pre-room draws) ----
    if (action === "getLastDraw") {
      const rawRoom = String(params.room || "").trim();
      const reqRoom = rawRoom === "ALL" ? "ALL" : normalizeRoom(rawRoom);
      const bundle = await fetchSystemSettings(false);
      const last = bundle.lastDraw;
      const lastRoomRaw = String(last?.room || "").trim();
      const lastRoom = lastRoomRaw === "ALL" ? "ALL" : normalizeRoom(lastRoomRaw);

      if (!reqRoom || reqRoom === "ALL") {
        return NextResponse.json({
          success: true,
          data: last && lastRoom ? last : null,
        });
      }
      if (bundle.lastDrawsByRoom[reqRoom]) {
        return NextResponse.json({
          success: true,
          data: bundle.lastDrawsByRoom[reqRoom],
        });
      }
      if (last && lastRoom && (lastRoom === reqRoom || lastRoom === "ALL")) {
        return NextResponse.json({ success: true, data: last });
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
        const fallback = getFallbackRooms();
        return NextResponse.json({
          success: true,
          data: fallback,
        });
      } catch (err) {
        console.error("getRooms failed, using fallback rooms:", err);
        let fallback = getFallbackRooms();
        if (fallback.length === 0) {
          await refreshTabGids(getSheetId());
          fallback = getFallbackRooms();
        }
        return NextResponse.json({
          success: true,
          data: fallback,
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
      if (gasRes?.success !== false) {
        systemSettingsCache = null;
      }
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
      const room = normalizeRoom(params.room);
      const no = Number(params.no);

      let allRows: SheetLotteryRow[] | null = null;
      let bundle: SystemSettingsBundle = EMPTY_SETTINGS_BUNDLE;
      try {
        const [rowsRes, bundleRes] = await Promise.all([
          fetchAllLotteries(false),
          fetchSystemSettings(false),
        ]);
        allRows = rowsRes;
        bundle = bundleRes;
      } catch (err) {
        console.error("CSV fetchAllLotteries failed, checking cache/GAS fallback:", err);
        if (lotteriesCsvCache) {
          allRows = lotteriesCsvCache.data;
          bundle = systemSettingsCache?.data ?? EMPTY_SETTINGS_BUNDLE;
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

      const cardWins = bundle.cardWins;
      const maxRowIndex = allRows.reduce((m, r) => Math.max(m, r.rowIndex), -1);
      const myRows: SheetLotteryRow[] = allRows
        .filter((r) => r.room === room && r.no === no)
        .map((r) => ({
          ...r,
          status: getEffectiveStatus(r, maxRowIndex, bundle.roomWatermarks),
        }));

      const now = Date.now();
      recentBoughtTickets = recentBoughtTickets.filter((b) => now - b.ts < 15_000);
      const myRecent = recentBoughtTickets.filter(
        (b) => normalizeRoom(b.room) === room && b.no === no
      );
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
              room,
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

    // Handle getAllPendingLotteries: read fresh CSV + room watermarks so admin sees accurate pending tickets
    if (action === "getAllPendingLotteries") {
      const rawFilterRoom = String(params.room || "").trim();
      const filterRoom =
        rawFilterRoom && rawFilterRoom !== "ALL" ? normalizeRoom(rawFilterRoom) : "";
      try {
        const [allRows, bundle] = await Promise.all([
          fetchAllLotteries(true),
          fetchSystemSettings(false),
        ]);
        const maxRowIndex = allRows.reduce((m, r) => Math.max(m, r.rowIndex), -1);
        const pending: LotteryTicket[] = allRows
          .filter(
            (r) =>
              getEffectiveStatus(r, maxRowIndex, bundle.roomWatermarks) === "pending" &&
              (!filterRoom || r.room === filterRoom)
          )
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
          gasRes.data = gasRes.data
            .map((t: Record<string, unknown>) => ({
              ...t,
              room: normalizeRoom(t.room),
              ticketNumber: normalizeTicketNumber(t.ticketNumber ?? t.ticket_number),
              no: Number(t.no),
              prizeWon: Number(t.prizeWon ?? t.prize_won ?? 0) || 0,
            }))
            .filter(
              (t: Record<string, unknown>) => !filterRoom || String(t.room || "") === filterRoom
            );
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

    // Handle drawLotto: per-room (or ALL) single 6-digit draw checking all 4 criteria & awarding KruSim cards
    if (action === "drawLotto") {
      const rawTargetRoom = String(params.room || "").trim();
      if (!rawTargetRoom) {
        return NextResponse.json(
          { success: false, error: "กรุณาเลือกห้องที่ต้องการออกรางวัล" },
          { status: 400 }
        );
      }
      const targetRoom = rawTargetRoom === "ALL" ? "ALL" : normalizeRoom(rawTargetRoom);
      if (!targetRoom) {
        return NextResponse.json(
          { success: false, error: "กรุณาเลือกห้องที่ต้องการออกรางวัล" },
          { status: 400 }
        );
      }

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

      const loadAllRows = async (): Promise<SheetLotteryRow[] | null> => {
        for (let attempt = 1; attempt <= 2; attempt++) {
          try {
            return await fetchAllLotteries(true);
          } catch (err) {
            console.error(`drawLotto CSV fetch attempt ${attempt} failed:`, err);
            if (attempt < 2) await new Promise((r) => setTimeout(r, 350));
          }
        }
        return null;
      };

      const [csvRows, settingsBundle] = await Promise.all([
        loadAllRows(),
        fetchSystemSettings(true),
      ]);

      let allRows: SheetLotteryRow[] | null = csvRows;
      let usedGasFallback = false;

      if (!allRows) {
        try {
          const pendingRes = await callGas("getAllPendingLotteries", {});
          if (pendingRes?.success && Array.isArray(pendingRes.data)) {
            usedGasFallback = true;
            allRows = pendingRes.data
              .map((t: Record<string, unknown>) => ({
                rowIndex: -1,
                roundDate: String(t.roundDate ?? t.round_date ?? ""),
                room: normalizeRoom(t.room),
                no: Number(t.no),
                name: String(t.name ?? ""),
                ticketNumber: normalizeTicketNumber(t.ticketNumber ?? t.ticket_number),
                status: String(t.status ?? "pending").trim().toLowerCase(),
                prizeWon: Number(t.prizeWon ?? t.prize_won ?? 0) || 0,
              }))
              .filter(
                (t: SheetLotteryRow) =>
                  t.status === "pending" && t.ticketNumber.length === 6 && Boolean(t.room)
              );
          }
        } catch (err) {
          console.error("drawLotto fallback getAllPendingLotteries failed:", err);
        }
      }

      if (!allRows) {
        return NextResponse.json(
          {
            success: false,
            error: "ไม่สามารถดึงรายการสลากรอตรวจได้ กรุณาลองใหม่อีกครั้ง",
          },
          { status: 502 }
        );
      }

      const maxRowIndex = allRows.reduce((m, r) => Math.max(m, r.rowIndex), -1);
      const allPending = usedGasFallback
        ? allRows
        : allRows.filter(
            (r) => getEffectiveStatus(r, maxRowIndex, settingsBundle.roomWatermarks) === "pending"
          );

      const targetTickets =
        targetRoom === "ALL"
          ? allPending
          : allPending.filter((r) => r.room === targetRoom);
      const remainingOther =
        targetRoom === "ALL"
          ? []
          : allPending.filter((r) => r.room !== targetRoom);

      if (usedGasFallback && remainingOther.length > 0 && targetTickets.length > 0) {
        return NextResponse.json(
          {
            success: false,
            error: "ไม่สามารถดึงลำดับแถวสลากเพื่อแยกตรวจรายห้องได้ชั่วคราว กรุณาลองใหม่อีกครั้ง",
          },
          { status: 502 }
        );
      }

      const drawnAt = new Date().toISOString();
      const winners: LottoWinner[] = [];
      const newWinRecords: CardWinRecord[] = [];
      let totalCards = 0;
      let totalRealCash = 0;

      for (const ticket of targetTickets) {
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

      const nextWatermarks: Record<string, number> = {};
      for (const [rm, wm] of Object.entries(settingsBundle.roomWatermarks)) {
        if (typeof wm === "number" && wm >= 0 && (usedGasFallback || wm <= maxRowIndex)) {
          nextWatermarks[rm] = wm;
        }
      }
      for (const ticket of targetTickets) {
        if (ticket.rowIndex >= 0) {
          nextWatermarks[ticket.room] = Math.max(
            nextWatermarks[ticket.room] ?? -1,
            ticket.rowIndex
          );
        }
      }

      const record: DrawRecord = {
        drawnAt,
        room: targetRoom,
        drawResult: derived,
        winners,
        totalPaid: 0,
        totalCards,
        totalRealCash,
        rewardMode: "cards",
      };

      const nextDrawsByRoom: Record<string, DrawRecord> = {
        ...settingsBundle.lastDrawsByRoom,
      };
      if (targetRoom === "ALL") {
        const roomsToUpdate = new Set<string>([
          ...getFallbackRooms(),
          ...Object.keys(nextDrawsByRoom),
          ...targetTickets.map((t) => t.room),
        ]);
        for (const rm of Array.from(roomsToUpdate)) {
          if (rm && rm !== "ALL") {
            nextDrawsByRoom[rm] = record;
          }
        }
      } else {
        nextDrawsByRoom[targetRoom] = record;
      }

      const mergedWins = [...newWinRecords, ...settingsBundle.cardWins].slice(0, 150);
      const shouldSyncAllSheet = remainingOther.length === 0 && targetTickets.length > 0;
      const persistedWatermarks = shouldSyncAllSheet ? {} : nextWatermarks;

      // Only call GAS drawLotto when NO other room still has pending tickets (since GAS marks ALL rooms checked)
      if (shouldSyncAllSheet) {
        const gasRes = await callGas(
          "drawLotto",
          {
            drawResult: { prize1st: "------", front3: "---", back3: "---", back2: "--" },
          },
          7000
        );
        if (!gasRes?.success) {
          return NextResponse.json(gasRes, { status: 502 });
        }
      }

      let settingsSaved = false;
      let settingsErrRes: Record<string, unknown> | null = null;
      try {
        const updRes = await callGas(
          "updateSettings",
          {
            updates: {
              last_draw: JSON.stringify(record),
              last_draws_by_room: JSON.stringify(nextDrawsByRoom),
              lotto_card_wins: JSON.stringify(mergedWins),
              lotto_room_watermarks: JSON.stringify(persistedWatermarks),
            },
          },
          7500
        );
        if (updRes?.success !== false) {
          settingsSaved = true;
        } else {
          settingsErrRes = updRes;
        }
      } catch (err) {
        console.error("Failed to persist draw settings / watermarks:", err);
      }

      if (!settingsSaved && remainingOther.length > 0) {
        return NextResponse.json(
          settingsErrRes || {
            success: false,
            error: "ไม่สามารถบันทึกสถานะการตรวจสลากรายห้องได้ กรุณาลองใหม่อีกครั้ง",
          },
          { status: 502 }
        );
      }

      lotteriesCsvCache = null;
      recentBoughtTickets =
        targetRoom === "ALL"
          ? []
          : recentBoughtTickets.filter((b) => normalizeRoom(b.room) !== targetRoom);

      systemSettingsCache = {
        data: {
          lastDraw: record,
          lastDrawsByRoom: nextDrawsByRoom,
          cardWins: mergedWins,
          roomWatermarks: persistedWatermarks,
        },
        ts: Date.now(),
      };

      return NextResponse.json({
        success: true,
        data: {
          room: targetRoom,
          winners,
          totalPaid: 0,
          totalCards,
          totalRealCash,
          drawResult: derived,
        },
      });
    }

    if (action === "adminUpdateMoney") {
      const room = normalizeRoom(params.room);
      const rawNos: unknown[] = Array.isArray(params.studentNos) ? params.studentNos : [];
      const studentNos = Array.from(
        new Set(rawNos.map((n) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0))
      );
      const amount = Number(params.amount);

      if (!room || studentNos.length === 0 || !Number.isFinite(amount) || amount === 0) {
        return NextResponse.json(
          { success: false, error: "ข้อมูลสำหรับอัปเดตยอดเงินไม่ถูกต้อง" },
          { status: 400 }
        );
      }

      const gasRes = await callGas(
        "adminUpdateMoney",
        {
          ...params,
          room,
          studentNos,
          amount,
        },
        15_000
      );
      return NextResponse.json(gasRes);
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
