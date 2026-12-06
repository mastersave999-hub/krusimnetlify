import type { DrawResult } from "./types";

export const LOTTO_PRIZE_RULES = {
  prize1st: {
    label: "6 ตัวตรง",
    reward: "การ์ดครูซิ้ม 5 ใบ + เงินสด(ชีวิตจริง) 1,000 บาท",
    cards: 5,
    realCash: 1000,
  },
  back3: {
    label: "เลขท้าย 3 ตัว",
    reward: "การ์ดครูซิ้ม 3 ใบ",
    cards: 3,
    realCash: 0,
  },
  front3: {
    label: "เลขหน้า 3 ตัว",
    reward: "การ์ดครูซิ้ม 2 ใบ",
    cards: 2,
    realCash: 0,
  },
  back2: {
    label: "เลขท้าย 2 ตัว",
    reward: "การ์ดครูซิ้ม 1 ใบ",
    cards: 1,
    realCash: 0,
  },
} as const;

export function normalizeTicketNumber(raw: unknown): string {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (!digits) return "";
  return digits.padStart(6, "0").slice(-6);
}

export function normalizeRoom(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (/^\d+\/\d+$/.test(s)) return s;
  if (/^\d+$/.test(s)) return s;

  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Bangkok",
      day: "numeric",
      month: "numeric",
    }).formatToParts(d);
    const day = parts.find((p) => p.type === "day")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    if (day && month) {
      return `${Number(day)}/${Number(month)}`;
    }
  }
  return s;
}

export function deriveDrawNumbers(winning6: string): DrawResult {
  const w = normalizeTicketNumber(winning6);
  return {
    prize1st: w,
    front3: w.slice(0, 3),
    back3: w.slice(-3),
    back2: w.slice(-2),
  };
}

export interface EvaluatedTicketPrize {
  prizeType: string;
  prizeReward: string;
  cardsCount: number;
  realCashAmount: number;
}

export function evaluateTicket(
  ticketNumber: string,
  winning6: string
): EvaluatedTicketPrize | null {
  const t = normalizeTicketNumber(ticketNumber);
  const w = normalizeTicketNumber(winning6);
  if (t.length !== 6 || w.length !== 6) return null;

  if (t === w) {
    return {
      prizeType: LOTTO_PRIZE_RULES.prize1st.label,
      prizeReward: LOTTO_PRIZE_RULES.prize1st.reward,
      cardsCount: LOTTO_PRIZE_RULES.prize1st.cards,
      realCashAmount: LOTTO_PRIZE_RULES.prize1st.realCash,
    };
  }

  const matchFront3 = t.slice(0, 3) === w.slice(0, 3);
  const matchBack3 = t.slice(-3) === w.slice(-3);
  const matchBack2 = !matchBack3 && t.slice(-2) === w.slice(-2);

  const types: string[] = [];
  let cards = 0;

  if (matchFront3) {
    types.push(LOTTO_PRIZE_RULES.front3.label);
    cards += LOTTO_PRIZE_RULES.front3.cards;
  }
  if (matchBack3) {
    types.push(LOTTO_PRIZE_RULES.back3.label);
    cards += LOTTO_PRIZE_RULES.back3.cards;
  }
  if (matchBack2) {
    types.push(LOTTO_PRIZE_RULES.back2.label);
    cards += LOTTO_PRIZE_RULES.back2.cards;
  }

  if (types.length === 0) return null;

  return {
    prizeType: types.join(", "),
    prizeReward: `การ์ดครูซิ้ม ${cards} ใบ`,
    cardsCount: cards,
    realCashAmount: 0,
  };
}

export function formatCardRewardSummary(
  cardsCount: number,
  realCashAmount: number
): string {
  if (cardsCount > 0 && realCashAmount > 0) {
    return `การ์ดครูซิ้ม ${cardsCount} ใบ + เงินสด(ชีวิตจริง) ${realCashAmount.toLocaleString("th-TH")} บาท`;
  }
  if (cardsCount > 0) {
    return `การ์ดครูซิ้ม ${cardsCount} ใบ`;
  }
  return "";
}
