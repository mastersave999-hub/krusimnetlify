import { NextRequest, NextResponse } from "next/server";
import {
  DEFAULT_GAS_URL,
  DEFAULT_PRIZES,
  GOOGLE_SHEET_ID,
  KNOWN_ROOM_GIDS,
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
import type {
  LotteryTicket,
  LottoWinner,
  Student,
  StudentAssignment,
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
}
let lastDrawCache: DrawRecord | null = null;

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
      if (lastDrawCache) return NextResponse.json({ success: true, data: lastDrawCache });
      try {
        const res = await callGas("getSettings", {});
        const raw = res?.data?.last_draw;
        if (typeof raw === "string" && raw.trim().startsWith("{")) {
          lastDrawCache = JSON.parse(raw) as DrawRecord;
          return NextResponse.json({ success: true, data: lastDrawCache });
        }
      } catch (err) {
        console.error("getLastDraw failed:", err);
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

    // Handle drawLotto: support both front3 AND back3 without breaking existing Apps Script
    if (action === "drawLotto") {
      const drawResult = (params.drawResult || {}) as {
        prize1st?: string;
        front3?: string;
        back3?: string;
        back2?: string;
      };

      let pendingTickets: LotteryTicket[] = [];
      let prizeBack3 = cachedBack3Prize;

      if (drawResult.back3) {
        try {
          const [pendingRes, settingsRes] = await Promise.all([
            callGas("getAllPendingLotteries", {}),
            callGas("getSettings", {}),
          ]);
          if (pendingRes?.success && Array.isArray(pendingRes.data)) {
            pendingTickets = pendingRes.data;
          }
          if (settingsRes?.success && settingsRes.data?.prize_back3) {
            prizeBack3 = Number(settingsRes.data.prize_back3) || cachedBack3Prize;
          }
        } catch (err) {
          console.error("Failed to pre-fetch pending lotteries for back3 check:", err);
        }
      }

      const gasRes = await callGas("drawLotto", params);
      if (!gasRes?.success) {
        return NextResponse.json(gasRes);
      }

      const data = gasRes.data || { winners: [], totalPaid: 0 };
      const winners: LottoWinner[] = Array.isArray(data.winners) ? [...data.winners] : [];
      let totalPaid = Number(data.totalPaid || 0);

      const gasAlreadyHandledBack3 =
        Boolean(data.back3Handled) ||
        winners.some((w) => String(w.prizeType || "").includes("เลขท้าย 3 ตัว"));

      if (drawResult.back3 && !gasAlreadyHandledBack3 && pendingTickets.length > 0) {
        const back3Winners = pendingTickets.filter(
          (t) =>
            t.status === "pending" &&
            String(t.ticketNumber || "").slice(-3) === drawResult.back3
        );

        for (const ticket of back3Winners) {
          try {
            await callGas("adminUpdateMoney", {
              room: ticket.room,
              studentNos: [ticket.no],
              amount: prizeBack3,
              note: `ถูกรางวัล: เลขท้าย 3 ตัว เลข ${ticket.ticketNumber}`,
            });

            totalPaid += prizeBack3;
            const existing = winners.find(
              (w) =>
                w.room === ticket.room &&
                Number(w.no) === Number(ticket.no) &&
                w.ticketNumber === ticket.ticketNumber
            );
            if (existing) {
              existing.prizeType = existing.prizeType
                ? `${existing.prizeType}, เลขท้าย 3 ตัว`
                : "เลขท้าย 3 ตัว";
              existing.prizeAmount = Number(existing.prizeAmount || 0) + prizeBack3;
            } else {
              winners.push({
                room: ticket.room,
                no: ticket.no,
                name: ticket.name,
                ticketNumber: ticket.ticketNumber,
                prizeType: "เลขท้าย 3 ตัว",
                prizeAmount: prizeBack3,
              });
            }
          } catch (err) {
            console.error("Failed to pay back3 prize for", ticket, err);
          }
        }
      }

      // Remember the latest draw so students can see results (best-effort persistence)
      const record: DrawRecord = {
        drawnAt: new Date().toISOString(),
        drawResult,
        winners: winners.map((w) => ({
          room: w.room,
          no: w.no,
          name: w.name,
          ticketNumber: w.ticketNumber,
          prizeType: w.prizeType,
          prizeAmount: w.prizeAmount,
        })),
        totalPaid,
      };
      lastDrawCache = record;
      try {
        await callGas("updateSettings", { updates: { last_draw: JSON.stringify(record) } }, 5000);
      } catch (err) {
        console.error("Failed to persist last_draw (non-fatal):", err);
      }

      return NextResponse.json({
        success: true,
        data: { winners, totalPaid },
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
