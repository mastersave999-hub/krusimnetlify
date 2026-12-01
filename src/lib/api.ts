import type {
  DrawLottoResponse,
  DrawResult,
  LotteryTicket,
  Settings,
  Student,
  Transaction,
} from "./types";

async function callApi<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch("/api/sheet", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...params }),
      cache: "no-store",
    });
  } catch (err) {
    console.error("Fetch to /api/sheet failed:", err);
    throw new Error("ไม่สามารถเชื่อมต่อไปยังระบบได้ กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต");
  }

  let json: { success?: boolean; data?: T; error?: string };
  try {
    json = await res.json();
  } catch (err) {
    console.error("Failed to parse API response JSON:", err);
    throw new Error("ระบบส่งข้อมูลตอบกลับไม่ถูกต้อง (Invalid JSON Response)");
  }

  if (!res.ok || !json?.success) {
    const msg = json?.error || `เกิดข้อผิดพลาดในการดึงข้อมูลจากระบบ (${res.status})`;
    console.error("KruSim API Error:", msg);
    throw new Error(msg);
  }

  return json.data as T;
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
