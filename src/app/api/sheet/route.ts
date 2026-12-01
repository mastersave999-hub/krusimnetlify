import { NextRequest, NextResponse } from "next/server";
import {
  DEFAULT_GAS_URL,
  DEFAULT_PRIZES,
  GOOGLE_SHEET_ID,
  KNOWN_ROOM_GIDS,
} from "@/lib/constants";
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
