import { NextRequest, NextResponse } from "next/server";
import {
  DEFAULT_GAS_URL,
  DEFAULT_PRIZES,
  GOOGLE_SHEET_ID,
  KNOWN_ROOM_GIDS,
  SYSTEM_LOTTERIES_GID,
  SYSTEM_SETTINGS_GID,
  SYSTEM_TRANSACTIONS_GID,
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
let gasStatusCache: { version: string; batchMode: boolean; ts: number; url: string } | null = null;

function getGasUrl(): string {
  return process.env.GOOGLE_SCRIPT_URL?.trim() || DEFAULT_GAS_URL;
}

async function detectGasStatus(): Promise<{ version: string; batchMode: boolean }> {
  const url = getGasUrl();
  if (gasStatusCache && gasStatusCache.url === url && Date.now() - gasStatusCache.ts < 5 * 60 * 1000) {
    return { version: gasStatusCache.version, batchMode: gasStatusCache.batchMode };
  }
  try {
    const res = await fetchWithManualRedirects(url, { method: "GET", timeoutMs: 4500 });
    if (res.ok) {
      const parsed = JSON.parse(res.text) as { version?: string };
      const version = typeof parsed?.version === "string" && parsed.version ? parsed.version : "1.0";
      const batchMode = version === "2.0" || Number.parseFloat(version) >= 2;
      gasStatusCache = { version, batchMode, ts: Date.now(), url };
      return { version, batchMode };
    }
  } catch {
    /* ignore */
  }
  return {
    version: gasStatusCache?.version ?? "1.0",
    batchMode: gasStatusCache?.batchMode ?? false,
  };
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

async function getTransactionsGid(): Promise<string | null> {
  const envGid = (process.env.SYSTEM_TRANSACTIONS_GID || "").trim();
  if (envGid) return envGid;
  if (isDefaultSheet()) return SYSTEM_TRANSACTIONS_GID;
  return resolveTabGid("System_Transactions");
}

async function getSettingsGid(): Promise<string | null> {
  const envGid = (process.env.SYSTEM_SETTINGS_GID || "").trim();
  if (envGid) return envGid;
  if (isDefaultSheet()) return SYSTEM_SETTINGS_GID;
  return resolveTabGid("System_Settings");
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
const liveSheetInFlight = new Map<
  string,
  Promise<{ headers: string[]; rows: string[][] } | null>
>();

async function fetchLiveRoomRows(
  room: string,
  bypassCache = false
): Promise<{
  headers: string[];
  rows: string[][];
} | null> {
  const cacheKey = `${getSheetId()}:${room}`;
  const cached = liveSheetCache.get(cacheKey);
  if (!bypassCache && cached && Date.now() - cached.ts < 5000) {
    return cached.data;
  }

  if (!bypassCache) {
    const inFlight = liveSheetInFlight.get(cacheKey);
    if (inFlight) return inFlight;
  }

  const promise = (async () => {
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
      liveSheetCache.set(cacheKey, { data, ts: Date.now() });
      return data;
    } catch {
      return cached?.data ?? null;
    } finally {
      liveSheetInFlight.delete(cacheKey);
    }
  })();

  if (!bypassCache) {
    liveSheetInFlight.set(cacheKey, promise);
  }
  return promise;
}

function invalidateRoomCache(room: string) {
  if (!room) return;
  const norm = normalizeRoom(room);
  liveSheetCache.delete(`${getSheetId()}:${room}`);
  liveSheetCache.delete(`${getSheetId()}:${norm}`);
}

function parseCsvNumber(raw: unknown): number {
  const cleaned = String(raw ?? "").replace(/,/g, "").trim();
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function isRawPinEmpty(raw: unknown): boolean {
  if (raw === null || raw === undefined) return true;
  const s = String(raw).trim();
  return s === "" || s === "null" || s === "undefined";
}

function buildStudentFromCsvRow(
  headers: string[],
  row: string[],
  includeAssignments: boolean
): Student | null {
  const noIdx = headers.findIndex((h) => h.toLowerCase().includes("no"));
  const colNo = noIdx >= 0 ? noIdx : 1;
  const parsedNo = parseInt((row[colNo] || "").trim(), 10);
  if (Number.isNaN(parsedNo)) return null;

  const baseStudent: Student = {
    money: parseCsvNumber(row[0]),
    no: parsedNo,
    name: (row[2] || "").trim(),
    scores: {
      midCollect30: row[3] ?? "",
      midExam20: row[4] ?? "",
      midTotal50: row[5] ?? "",
      finalCollect30: row[6] ?? "",
      finalExam20: row[7] ?? "",
      finalTotal50: row[8] ?? "",
      total100: row[9] ?? "",
      grade: row[10] ?? "",
    },
    pin: isRawPinEmpty(row[11]) ? "" : "1",
    redeemedPoints: parseCsvNumber(row[12]),
  };

  const enriched = extractStudentAssignments(headers, row, baseStudent);
  if (!includeAssignments) {
    const { assignments: _assignments, lastUpdated: _lastUpdated, ...summary } = enriched;
    void _assignments;
    void _lastUpdated;
    return summary;
  }
  return enriched;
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
  const settings = await fetchSettingsRaw(false);
  const pw = settings?.admin_password;
  if (pw === undefined || pw === null || String(pw).trim() === "") {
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
let settingsRawCache: { data: Record<string, unknown>; ts: number } | null = null;
let settingsRawInFlight: Promise<Record<string, unknown> | null> | null = null;
let lotteriesCsvCache: { data: SheetLotteryRow[]; ts: number } | null = null;
let lotteriesCsvInFlight: Promise<SheetLotteryRow[]> | null = null;
let transactionsCsvCache: { data: Transaction[]; ts: number } | null = null;
let transactionsCsvInFlight: Promise<Transaction[] | null> | null = null;
let recentBoughtTickets: Array<{
  room: string;
  no: number;
  name: string;
  ticketNumber: string;
  roundDate: string;
  ts: number;
}> = [];

async function fetchAllLotteries(bypassCache = false): Promise<SheetLotteryRow[]> {
  if (!bypassCache && lotteriesCsvCache && Date.now() - lotteriesCsvCache.ts < 4000) {
    return lotteriesCsvCache.data;
  }
  if (!bypassCache && lotteriesCsvInFlight) {
    return lotteriesCsvInFlight;
  }

  const promise = (async () => {
    try {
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
    } finally {
      if (!bypassCache) lotteriesCsvInFlight = null;
    }
  })();

  if (!bypassCache) lotteriesCsvInFlight = promise;
  return promise;
}

async function fetchAllTransactions(bypassCache = false): Promise<Transaction[] | null> {
  if (!bypassCache && transactionsCsvCache && Date.now() - transactionsCsvCache.ts < 4000) {
    return transactionsCsvCache.data;
  }
  if (!bypassCache && transactionsCsvInFlight) {
    return transactionsCsvInFlight;
  }

  const promise = (async () => {
    try {
      const sheetId = getSheetId();
      const txGid = await getTransactionsGid();
      if (!txGid) return null;

      const csvRes = await fetchWithManualRedirects(
        `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${txGid}&t=${Date.now()}`,
        { timeoutMs: 6000 }
      );
      if (!csvRes.ok) return null;

      const rows = parseCsv(csvRes.text);
      const dataRows = rows.length > 1 ? rows.slice(1) : [];
      const parsed: Transaction[] = [];

      for (let i = 0; i < dataRows.length; i++) {
        const r = dataRows[i];
        const timestamp = (r[0] || "").trim();
        const type = (r[1] || "").trim();
        if (!timestamp || !type) continue;
        parsed.push({
          timestamp,
          type,
          fromRoomNo: (r[2] || "").trim(),
          toRoomNo: (r[3] || "").trim(),
          amount: parseCsvNumber(r[4]),
          netReceived: parseCsvNumber(r[5]),
          note: r[6] ?? "",
        });
      }

      transactionsCsvCache = { data: parsed, ts: Date.now() };
      return parsed;
    } catch {
      return transactionsCsvCache?.data ?? null;
    } finally {
      if (!bypassCache) transactionsCsvInFlight = null;
    }
  })();

  if (!bypassCache) transactionsCsvInFlight = promise;
  return promise;
}

async function fetchSettingsRaw(bypassCache = false): Promise<Record<string, unknown> | null> {
  if (!bypassCache && settingsRawCache && Date.now() - settingsRawCache.ts < 30_000) {
    return settingsRawCache.data;
  }
  if (!bypassCache && settingsRawInFlight) {
    return settingsRawInFlight;
  }

  const promise = (async () => {
    try {
      try {
        const sheetId = getSheetId();
        const settingsGid = await getSettingsGid();
        if (settingsGid) {
          const csvRes = await fetchWithManualRedirects(
            `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${settingsGid}&t=${Date.now()}`,
            { timeoutMs: SHEET_CSV_TIMEOUT_MS }
          );
          if (csvRes.ok) {
            const rows = parseCsv(csvRes.text);
            const dataRows = rows.length > 1 ? rows.slice(1) : [];
            const out: Record<string, unknown> = {};
            for (const r of dataRows) {
              const key = (r[0] || "").trim();
              if (!key) continue;
              out[key] = r[1] ?? "";
            }
            if (Object.keys(out).length > 0) {
              if (out.admin_password !== undefined && out.admin_password !== null) {
                secretCache = {
                  value: `${String(out.admin_password)}|${getGasUrl()}`,
                  ts: Date.now(),
                };
              }
              settingsRawCache = { data: out, ts: Date.now() };
              return out;
            }
          }
        }
      } catch (err) {
        console.error("fetchSettingsRaw CSV failed, falling back to GAS:", err);
      }

      try {
        const res = await callGas("getSettings", {}, 5500);
        if (res?.success && res.data && typeof res.data === "object") {
          const d = res.data as Record<string, unknown>;
          if (d.admin_password !== undefined && d.admin_password !== null) {
            secretCache = { value: `${String(d.admin_password)}|${getGasUrl()}`, ts: Date.now() };
          }
          settingsRawCache = { data: d, ts: Date.now() };
          return d;
        }
      } catch (err) {
        console.error("fetchSettingsRaw GAS fallback failed:", err);
      }
      return settingsRawCache?.data ?? null;
    } finally {
      if (!bypassCache) settingsRawInFlight = null;
    }
  })();

  if (!bypassCache) settingsRawInFlight = promise;
  return promise;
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
    const d = await fetchSettingsRaw(bypassCache);
    if (d) {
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
      const settingsData = await fetchSettingsRaw(true);
      const real = settingsData?.admin_password;
      const given = String(params.password ?? "");
      if (!settingsData || real === undefined || real === null) {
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

      const gasRes = await callGas("transfer", params, 15_000);
      if (gasRes?.success && gasRes?.data?.success !== false) {
        invalidateRoomCache(fromRoom);
        invalidateRoomCache(toRoom);
        transactionsCsvCache = null;
      }
      return NextResponse.json(gasRes);
    }

    if (action === "redeemPoints") {
      const room = String(params.room || "").trim();
      const gasRes = await callGas("redeemPoints", params, 15_000);
      if (gasRes?.success && gasRes?.data?.success !== false) {
        invalidateRoomCache(room);
        transactionsCsvCache = null;
      }
      return NextResponse.json(gasRes);
    }

    // ---- getGasStatus: lightweight check for GAS v2.0 batch support (0 LockService wait) ----
    if (action === "getGasStatus") {
      const status = await detectGasStatus();
      return NextResponse.json({ success: true, data: status });
    }

    // ---- verifyPin: rate limit + CSV-first verify + issue persistent student token ----
    if (action === "verifyPin") {
      const room = String(params.room || "");
      const no = Number(params.no);
      const givenPin = String(params.pin ?? "").trim();
      const keyStudent = `pin:${room}:${no}`;
      const keyIp = `pinip:${ip}`;
      const locked = Math.max(checkLock(keyStudent), checkLock(keyIp));
      if (locked) {
        return NextResponse.json(
          { success: false, error: lockMessage(locked) },
          { status: 429 }
        );
      }

      const checkPinInSheet = (sheet: { headers: string[]; rows: string[][] } | null) => {
        if (!sheet) return null;
        const noIdx = sheet.headers.findIndex((h) => h.toLowerCase().includes("no"));
        const colNo = noIdx >= 0 ? noIdx : 1;
        const matchedRow = sheet.rows.find((r) => parseInt(r[colNo], 10) === no);
        if (!matchedRow) return null;
        const rawPin = matchedRow[11];
        return !isRawPinEmpty(rawPin) && String(rawPin).trim() === givenPin;
      };

      let verified: boolean | null = null;
      if (room && !Number.isNaN(no)) {
        const hadWarmCache = liveSheetCache.has(`${getSheetId()}:${room}`);
        const liveSheet = await fetchLiveRoomRows(room, false);
        verified = checkPinInSheet(liveSheet);
        // If cached CSV returned mismatch, verify once against fresh CSV in case PIN was just set/reset
        if (verified === false && hadWarmCache) {
          const freshSheet = await fetchLiveRoomRows(room, true);
          const freshResult = checkPinInSheet(freshSheet);
          if (freshResult !== null) verified = freshResult;
        }
      }

      if (verified === null) {
        const gasRes = await callGas("verifyPin", params, 10_000);
        if (!gasRes?.success) {
          return NextResponse.json(gasRes);
        }
        verified = gasRes.data === true;
      }

      if (verified) {
        clearFailures(keyStudent);
        const material = await getSecretMaterial();
        const token = signToken(
          { t: "student", room, no, exp: Date.now() + STUDENT_TOKEN_TTL_MS },
          material
        );
        return NextResponse.json({ success: true, data: true, token });
      }
      registerFailure(keyStudent, 5, 5 * 60 * 1000);
      registerFailure(keyIp, 30, 5 * 60 * 1000);
      return NextResponse.json({ success: true, data: false });
    }

    // ---- setPin: only allowed when no PIN exists yet ----
    if (action === "setPin") {
      const room = String(params.room || "");
      const no = Number(params.no);
      let hasExistingPin = false;
      const liveSheet = room ? await fetchLiveRoomRows(room, true) : null;
      if (liveSheet) {
        const noIdx = liveSheet.headers.findIndex((h) => h.toLowerCase().includes("no"));
        const colNo = noIdx >= 0 ? noIdx : 1;
        const matchedRow = liveSheet.rows.find((r) => parseInt(r[colNo], 10) === no);
        if (matchedRow && !isRawPinEmpty(matchedRow[11])) {
          hasExistingPin = true;
        }
      } else {
        const existing = await callGas("getStudent", { room, no });
        if (existing?.success && existing.data?.pin) {
          hasExistingPin = true;
        }
      }
      if (hasExistingPin) {
        return NextResponse.json({
          success: false,
          error: "บัญชีนี้ตั้งรหัส PIN แล้ว หากลืมรหัสกรุณาแจ้งครูเพื่อรีเซ็ต",
        });
      }
      const gasRes = await callGas("setPin", params, 15_000);
      if (gasRes?.success && gasRes.data === true) {
        invalidateRoomCache(room);
        const material = await getSecretMaterial();
        const token = signToken(
          { t: "student", room, no, exp: Date.now() + STUDENT_TOKEN_TTL_MS },
          material
        );
        return NextResponse.json({ ...gasRes, token });
      }
      return NextResponse.json(gasRes);
    }

    // ---- getStudents: CSV-first (0 GAS lock wait) with GAS fallback ----
    if (action === "getStudents") {
      const room = String(params.room || "").trim();
      const fresh = params.fresh === true;
      if (room) {
        const liveSheet = await fetchLiveRoomRows(room, fresh);
        if (liveSheet) {
          const students: Student[] = [];
          for (const row of liveSheet.rows) {
            const st = buildStudentFromCsvRow(liveSheet.headers, row, false);
            if (st) students.push(st);
          }
          if (students.length > 0) {
            return NextResponse.json({ success: true, data: students });
          }
        }
      }

      const gasRes = await callGas("getStudents", params);
      if (gasRes?.success && Array.isArray(gasRes.data)) {
        gasRes.data = gasRes.data.map((rawStudent: Record<string, unknown>) => {
          const baseScores =
            rawStudent.scores && typeof rawStudent.scores === "object"
              ? (rawStudent.scores as Record<string, unknown>)
              : {};
          return sanitizeStudent({
            ...rawStudent,
            scores: {
              ...baseScores,
              total100:
                baseScores.total100 !== undefined && baseScores.total100 !== ""
                  ? baseScores.total100
                  : "-",
              grade:
                baseScores.grade !== undefined && baseScores.grade !== ""
                  ? baseScores.grade
                  : "-",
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
      const fresh = params.fresh === true;
      const bundle = await fetchSystemSettings(fresh);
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

    // Handle getRooms: fast /htmlview tab discovery (0 GAS lock wait) with 60s cache and GAS fallback
    if (action === "getRooms") {
      if (roomsCache && Date.now() - roomsCache.ts < ROOMS_CACHE_TTL_MS) {
        return NextResponse.json({ success: true, data: roomsCache.data });
      }
      try {
        const tabs = await refreshTabGids(getSheetId());
        const discovered = Object.keys(tabs).filter((name) => !name.startsWith("System_"));
        if (discovered.length > 0) {
          roomsCache = { data: discovered, ts: Date.now() };
          return NextResponse.json({ success: true, data: discovered });
        }
      } catch {
        /* fallback to GAS */
      }
      try {
        const gasRes = await callGas("getRooms", params, 6500);
        if (gasRes?.success && Array.isArray(gasRes.data) && gasRes.data.length > 0) {
          roomsCache = { data: gasRes.data, ts: Date.now() };
          return NextResponse.json(gasRes);
        }
        return NextResponse.json({ success: true, data: getFallbackRooms() });
      } catch (err) {
        console.error("getRooms failed, using fallback rooms:", err);
        return NextResponse.json({ success: true, data: getFallbackRooms() });
      }
    }

    // Handle getSettings: CSV-first (0 GAS lock wait) & ensure prize_back3 is included
    if (action === "getSettings") {
      const raw = await fetchSettingsRaw(params.fresh === true);
      if (raw) {
        const data: Record<string, unknown> = { ...raw };
        if (data.prize_back3 === undefined || data.prize_back3 === null || data.prize_back3 === "") {
          data.prize_back3 = cachedBack3Prize;
        } else {
          cachedBack3Prize = Number(data.prize_back3) || DEFAULT_PRIZES.prize_back3;
        }
        if (!isAdmin) delete data.admin_password;
        return NextResponse.json({ success: true, data });
      }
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
      const gasRes = await callGas("updateSettings", params, 15_000);
      if (gasRes?.success !== false) {
        settingsRawCache = null;
        systemSettingsCache = null;
        secretCache = null;
      }
      return NextResponse.json(gasRes);
    }

    // Handle getStudent: CSV-first (0 GAS lock wait) with live assignments & GAS fallback
    if (action === "getStudent") {
      const room = String(params.room || "").trim();
      const no = Number(params.no);
      const fresh = params.fresh === true;
      if (room && !Number.isNaN(no)) {
        const liveSheet = await fetchLiveRoomRows(room, fresh);
        if (liveSheet) {
          const noIdx = liveSheet.headers.findIndex((h) => h.toLowerCase().includes("no"));
          const colNo = noIdx >= 0 ? noIdx : 1;
          const matchedRow = liveSheet.rows.find((r) => parseInt(r[colNo], 10) === no);
          if (matchedRow) {
            const st = buildStudentFromCsvRow(liveSheet.headers, matchedRow, true);
            if (st) {
              return NextResponse.json({ success: true, data: st });
            }
          } else {
            return NextResponse.json({ success: true, data: null });
          }
        }
      }

      const gasRes = await callGas("getStudent", params);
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

      const roomStr = String(params.room || "").trim();
      const gasRes = await callGas("buyLotto", { ...params, ticketNumber }, 15_000);
      if (gasRes?.success && gasRes?.data?.success !== false) {
        invalidateRoomCache(roomStr);
        lotteriesCsvCache = null;
        transactionsCsvCache = null;
        const now = Date.now();
        recentBoughtTickets = recentBoughtTickets.filter((b) => now - b.ts < 15_000);
        recentBoughtTickets.push({
          room: roomStr,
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
      const fresh = params.fresh === true;

      let allRows: SheetLotteryRow[] | null = null;
      let bundle: SystemSettingsBundle = EMPTY_SETTINGS_BUNDLE;
      try {
        const [rowsRes, bundleRes] = await Promise.all([
          fetchAllLotteries(fresh),
          fetchSystemSettings(fresh),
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

    // Handle getMyTransactions: CSV-first (0 GAS lock wait) & filter transfer_out/transfer_in to the student's actual side
    if (action === "getMyTransactions") {
      const me = `${normalizeRoom(params.room)}#${Number(params.no)}`;
      const allTxs = await fetchAllTransactions(params.fresh === true);
      if (allTxs) {
        const mine = allTxs
          .filter((tx) => {
            const fromKey = String(tx.fromRoomNo || "").trim();
            const toKey = String(tx.toRoomNo || "").trim();
            if (tx.type === "transfer_out") return fromKey === me;
            if (tx.type === "transfer_in") return toKey === me;
            return fromKey === me || toKey === me;
          })
          .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
          .slice(0, 50);
        return NextResponse.json({ success: true, data: mine });
      }

      const gasRes = await callGas("getMyTransactions", params);
      if (gasRes?.success && Array.isArray(gasRes.data)) {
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

      // Only call GAS drawLotto when NO other room still has pending tickets (since legacy GAS marks ALL rooms checked)
      if (shouldSyncAllSheet) {
        const gasRes = await callGas(
          "drawLotto",
          {
            room: targetRoom,
            drawResult: { prize1st: "------", front3: "---", back3: "---", back2: "--" },
          },
          12_000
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
          12_000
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
      settingsRawCache = null;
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
      if (gasRes?.success && gasRes?.data?.success !== false) {
        invalidateRoomCache(room);
        transactionsCsvCache = null;
      }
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
