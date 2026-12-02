import { createHmac, createHash, timingSafeEqual } from "crypto";

/**
 * Stateless signed tokens (HMAC-SHA256). No database needed.
 * Secret = AUTH_SECRET env (recommended) mixed with the Google Sheet admin password,
 * so tokens can't be forged without knowing server-side secrets.
 */

export type TokenPayload =
  | { t: "student"; room: string; no: number; exp: number }
  | { t: "admin"; exp: number };

export const STUDENT_TOKEN_TTL_MS = 180 * 24 * 60 * 60 * 1000; // ~6 months
export const ADMIN_TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

function b64url(buf: Buffer | string) {
  return Buffer.from(buf).toString("base64url");
}

function deriveKey(secretMaterial: string) {
  return createHash("sha256")
    .update(`krusim-auth|${process.env.AUTH_SECRET || ""}|${secretMaterial}`)
    .digest();
}

export function signToken(payload: TokenPayload, secretMaterial: string): string {
  const body = b64url(JSON.stringify(payload));
  const sig = createHmac("sha256", deriveKey(secretMaterial)).update(body).digest();
  return `${body}.${b64url(sig)}`;
}

export function verifyToken(
  token: string | null | undefined,
  secretMaterial: string
): TokenPayload | null {
  if (!token || typeof token !== "string") return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", deriveKey(secretMaterial)).update(body).digest();
  let given: Buffer;
  try {
    given = Buffer.from(sig, "base64url");
  } catch {
    return null;
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as TokenPayload;
    if (!payload || typeof payload.exp !== "number" || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

// ---- Best-effort in-memory rate limiter (per server instance) ----
interface Bucket {
  fails: number;
  lockedUntil: number;
  lastFail: number;
}
const buckets = new Map<string, Bucket>();

export function checkLock(key: string): number {
  const b = buckets.get(key);
  if (!b) return 0;
  const left = b.lockedUntil - Date.now();
  return left > 0 ? left : 0;
}

export function registerFailure(key: string, maxFails: number, lockMs: number) {
  const now = Date.now();
  const b = buckets.get(key) ?? { fails: 0, lockedUntil: 0, lastFail: now };
  // forget old failures after 15 minutes
  if (now - b.lastFail > 15 * 60 * 1000) b.fails = 0;
  b.fails += 1;
  b.lastFail = now;
  if (b.fails >= maxFails) {
    b.lockedUntil = now + lockMs;
    b.fails = 0;
  }
  buckets.set(key, b);
  if (buckets.size > 5000) {
    buckets.forEach((v, k) => {
      if (v.lockedUntil < now && now - v.lastFail > 15 * 60 * 1000) buckets.delete(k);
    });
  }
}

export function clearFailures(key: string) {
  buckets.delete(key);
}
