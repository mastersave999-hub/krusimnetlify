import type {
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
]);

const RETRYABLE_STATUSES = new Set([502, 503, 504]);

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callApi<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const maxAttempts = RETRYABLE_READ_ACTIONS.has(action) ? 2 : 1;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res: Response;
    try {
      res = await fetch("/api/sheet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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

    return json.data as T;
  }

  throw lastError ?? new Error("เกิดข้อผิดพลาดในการดึงข้อมูลจากระบบ");
}

export const api = {
  getRooms: () => callApi<string[]>("getRooms"),
  getStudents: (room: string) => callApi<Student[]>("getStudents", { room }),
  getStudent: (room: string, no: number) => callApi<Student | null>("getStudent", { room, no }),
  setPin: (room: string, no: number, pin: string) =>
    callApi<boolean>("setPin", { room, no, pin }),
  verifyPin: (room: string, no: number, pin: string) =>
    callApi<boolean>("verifyPin", { room, no, pin }),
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
  getMyLotteries: (room: string, no: number) =>
    callApi<LotteryTicket[]>("getMyLotteries", { room, no }),
  getMyTransactions: (room: string, no: number) =>
    callApi<Transaction[]>("getMyTransactions", { room, no }),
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
  drawLotto: (drawResult: DrawResult) =>
    callApi<DrawLottoResponse>("drawLotto", { drawResult }),
};
