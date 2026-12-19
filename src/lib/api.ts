import {
  clearAdminToken,
  clearStudentSession,
  getAdminToken,
  getStudentToken,
} from "./session";
import type {
  LastDraw,
  DrawLottoResponse,
  DrawResult,
  LotteryTicket,
  Settings,
  Student,
  Transaction,
} from "./types";

const RETRYABLE_READ_ACTIONS = new Set([
  "getRooms",
  "getStudents",
  "getStudent",
  "verifyPin",
  "getMyLotteries",
  "getMyTransactions",
  "getSettings",
  "getAllPendingLotteries",
  "getLastDraw",
  "getGasStatus",
]);

const RETRYABLE_STATUSES = new Set([502, 503, 504]);

function authHeaders(): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  const st = getStudentToken();
  const ad = getAdminToken();
  if (st) h["x-student-token"] = st;
  if (ad) h["x-admin-token"] = ad;
  return h;
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const ADMIN_ONLY_ACTIONS = new Set([
  "updateSettings",
  "adminUpdateMoney",
  "drawLotto",
  "getAllPendingLotteries",
]);

async function callApi<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  return (await callApiFull<T>(action, params)).data;
}

async function callApiFull<T>(
  action: string,
  params: Record<string, unknown> = {}
): Promise<{ data: T; token?: string }> {
  const maxAttempts = RETRYABLE_READ_ACTIONS.has(action) ? 2 : 1;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res: Response;
    try {
      res = await fetch("/api/sheet", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ action, ...params }),
        cache: "no-store",
      });
    } catch (err) {
      console.error(`Fetch to /api/sheet failed (attempt ${attempt}):`, err);
      lastError = new Error(
        "ไม่สามารถเชื่อมต่อไปยังระบบได้ กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต"
      );
      if (attempt < maxAttempts) {
        await delay(600);
        continue;
      }
      throw lastError;
    }

    let json: {
      token?: string;
      code?: string;
      success?: boolean;
      data?: T;
      error?: string;
      errorMessage?: string;
      message?: string;
    } | null = null;

    try {
      json = await res.json();
    } catch (err) {
      console.error(`Failed to parse API response JSON (HTTP ${res.status}):`, err);
      if (RETRYABLE_STATUSES.has(res.status) && attempt < maxAttempts) {
        await delay(600);
        continue;
      }
      throw new Error(
        RETRYABLE_STATUSES.has(res.status)
          ? `ระบบกำลังเชื่อมต่อกับฐานข้อมูลช้ากว่าปกติ กรุณาลองใหม่อีกครั้ง (${res.status})`
          : `ระบบส่งข้อมูลตอบกลับไม่ถูกต้อง (${res.status})`
      );
    }

    if (!res.ok || !json?.success) {
      if (RETRYABLE_STATUSES.has(res.status) && attempt < maxAttempts) {
        await delay(600);
        continue;
      }
      if (res.status === 401 && json?.code === "AUTH" && typeof window !== "undefined") {
        if (ADMIN_ONLY_ACTIONS.has(action)) {
          clearAdminToken();
          window.location.href = "/admin";
        } else {
          clearStudentSession();
          window.location.href = "/";
        }
      }
      const msg =
        json?.error ||
        (RETRYABLE_STATUSES.has(res.status)
          ? `การเชื่อมต่อกับระบบใช้เวลานานเกินกำหนด กรุณาลองใหม่อีกครั้ง (${res.status})`
          : json?.errorMessage ||
            json?.message ||
            `เกิดข้อผิดพลาดในการดึงข้อมูลจากระบบ (${res.status})`);
      console.error("KruSim API Error:", msg);
      throw new Error(msg);
    }

    return { data: json.data as T, token: json.token };
  }

  throw lastError ?? new Error("เกิดข้อผิดพลาดในการดึงข้อมูลจากระบบ");
}

export const api = {
  getRooms: () => callApi<string[]>("getRooms"),
  getGasStatus: () => callApi<{ version: string; batchMode: boolean }>("getGasStatus"),
  getStudents: (room: string, fresh = false) =>
    callApi<Student[]>("getStudents", fresh ? { room, fresh: true } : { room }),
  getStudent: (room: string, no: number, fresh = false) =>
    callApi<Student | null>("getStudent", fresh ? { room, no, fresh: true } : { room, no }),
  setPin: (room: string, no: number, pin: string) =>
    callApiFull<boolean>("setPin", { room, no, pin }),
  verifyPin: (room: string, no: number, pin: string) =>
    callApiFull<boolean>("verifyPin", { room, no, pin }),
  adminLogin: (password: string) => callApiFull<boolean>("adminLogin", { password }),
  getLastDraw: (room?: string, fresh = false) =>
    callApi<LastDraw | null>("getLastDraw", {
      ...(room ? { room } : {}),
      ...(fresh ? { fresh: true } : {}),
    }),
  transfer: (
    fromRoom: string,
    fromNo: number,
    toRoom: string,
    toNo: number,
    amount: number
  ) =>
    callApi<{ success: boolean; error?: string }>("transfer", {
      fromRoom,
      fromNo,
      toRoom,
      toNo,
      amount,
    }),
  redeemPoints: (room: string, no: number, points: number) =>
    callApi<{ success: boolean; error?: string }>("redeemPoints", { room, no, points }),
  buyLotto: (room: string, no: number, ticketNumber: string) =>
    callApi<{ success: boolean; error?: string }>("buyLotto", {
      room,
      no,
      ticketNumber,
    }),
  getMyLotteries: (room: string, no: number, fresh = false) =>
    callApi<LotteryTicket[]>(
      "getMyLotteries",
      fresh ? { room, no, fresh: true } : { room, no }
    ),
  getMyTransactions: (room: string, no: number, fresh = false) =>
    callApi<Transaction[]>(
      "getMyTransactions",
      fresh ? { room, no, fresh: true } : { room, no }
    ),
  getSettings: () => callApi<Settings>("getSettings"),
  updateSettings: (updates: Partial<Settings>) =>
    callApi<boolean>("updateSettings", { updates }),
  adminUpdateMoney: (room: string, studentNos: number[], amount: number, note?: string) =>
    callApi<{ success: boolean; updated: number }>("adminUpdateMoney", {
      room,
      studentNos,
      amount,
      note,
    }),
  getAllPendingLotteries: () => callApi<LotteryTicket[]>("getAllPendingLotteries"),
  drawLotto: (drawResult: DrawResult, room: string) =>
    callApi<DrawLottoResponse>("drawLotto", { drawResult, room }),
};
