import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatMoney(amount: number | string | undefined | null): string {
  const num = typeof amount === "string" ? parseFloat(amount.replace(/,/g, "")) : Number(amount ?? 0);
  if (Number.isNaN(num)) return "0";
  return num.toLocaleString("th-TH");
}

export function generateRandomLotto(): string {
  return String(Math.floor(Math.random() * 1000000)).padStart(6, "0");
}

export function formatDateTime(isoString: string): string {
  if (!isoString) return "";
  try {
    const date = new Date(isoString);
    return date.toLocaleString("th-TH", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return isoString;
  }
}

export function getTransactionLabel(type: string): string {
  const labels: Record<string, string> = {
    transfer_out: "โอนเงินออก",
    transfer_in: "รับเงินโอน",
    buy_lotto: "ซื้อสลาก",
    lotto_prize: "ถูกรางวัล",
    redeem_points: "แลกคะแนน",
    admin_add: "ครูซิ้มเพิ่มเงิน",
    admin_deduct: "ครูซิ้มหักเงิน",
  };
  return labels[type] || type;
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
