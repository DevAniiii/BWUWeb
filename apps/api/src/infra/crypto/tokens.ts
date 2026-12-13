import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";


export function generateOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function hmacSha256Hex(secret: string, value: string): string {
  return createHmac("sha256", secret).update(value).digest("hex");
}

export function timingSafeEqualString(a: string, b: string): boolean {
  const bufferA = Buffer.from(a, "utf8");
  const bufferB = Buffer.from(b, "utf8");
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}

const UNAMBIGUOUS_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const SYMBOLS = "!@#$%^&*";

export function generateTemporaryPassword(length = 14): string {
  const required = [
    pick(UNAMBIGUOUS_ALPHABET.slice(0, 24)),
    pick(UNAMBIGUOUS_ALPHABET.slice(24, 49)),
    pick("23456789"),
    pick(SYMBOLS),
  ];
  const remaining = Array.from({ length: Math.max(required.length, length - required.length) }, () =>
    pick(UNAMBIGUOUS_ALPHABET + SYMBOLS),
  );
  return shuffle([...required, ...remaining]).join("");
}

function pick(alphabet: string): string {
  return alphabet[randomInt(0, alphabet.length)];
}

function shuffle(items: string[]): string[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = randomInt(0, i + 1);
    const swap = items[i];
    items[i] = items[j];
    items[j] = swap;
  }
  return items;
}

export function deriveCsrfToken(sessionSecret: string, sessionId: string): string {
  return hmacSha256Hex(sessionSecret, `csrf:${sessionId}`);
}

export function generateNumericCode(digits = 6): string {
  const max = 10 ** digits;
  return String(randomInt(0, max)).padStart(digits, "0");
}
