import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

/**
 * Token and identifier generation.
 *
 * All randomness comes from `node:crypto`, never from `Math.random`, which is not
 * cryptographically secure and is trivially predictable from observed output.
 *
 * Tokens are returned to the client exactly once and only their SHA-256 digest is
 * persisted, so a database disclosure does not yield usable reset links or
 * sessions. SHA-256 is sufficient here — unlike a password, a 256-bit random token
 * has no guessable structure, so a slow KDF would add latency without adding
 * resistance.
 */

/** URL-safe random token with `bytes` of entropy (default 32 bytes = 256 bits). */
export function generateOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** Lowercase hexadecimal SHA-256 digest, used for storing token lookups. */
export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Keyed digest, used to bind a CSRF token to its session without storing it raw. */
export function hmacSha256Hex(secret: string, value: string): string {
  return createHmac("sha256", secret).update(value).digest("hex");
}

/**
 * Constant-time string comparison.
 *
 * `===` short-circuits on the first differing byte, which leaks the length of a
 * shared prefix to an attacker who can measure response times. Any comparison of
 * a secret supplied by a client against a stored value must use this.
 */
export function timingSafeEqualString(a: string, b: string): boolean {
  const bufferA = Buffer.from(a, "utf8");
  const bufferB = Buffer.from(b, "utf8");
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}

const UNAMBIGUOUS_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const SYMBOLS = "!@#$%^&*";

/**
 * Generates a strong temporary password that a person can read aloud and retype.
 *
 * Visually ambiguous characters (O/0, I/l/1) are excluded because these passwords
 * are dictated and handwritten in practice. The result always satisfies the
 * password policy: at least one lowercase, one uppercase, one digit and one
 * symbol.
 */
export function generateTemporaryPassword(length = 14): string {
  const required = [
    pick(UNAMBIGUOUS_ALPHABET.slice(0, 24)), // uppercase
    pick(UNAMBIGUOUS_ALPHABET.slice(24, 49)), // lowercase
    pick("23456789"), // digit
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

/** Fisher–Yates shuffle using a CSPRNG, so required characters are not positional. */
function shuffle(items: string[]): string[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = randomInt(0, i + 1);
    const swap = items[i];
    items[i] = items[j];
    items[j] = swap;
  }
  return items;
}

/**
 * Derives the CSRF token handed to the browser for a session.
 *
 * Binding the token to the session identifier means a token captured from one
 * session is useless in another, and the server never has to persist the token
 * itself — it recomputes the expected value from the session record.
 */
export function deriveCsrfToken(sessionSecret: string, sessionId: string): string {
  return hmacSha256Hex(sessionSecret, `csrf:${sessionId}`);
}

/** Numeric code for a short-lived verification step (password reset by email). */
export function generateNumericCode(digits = 6): string {
  const max = 10 ** digits;
  return String(randomInt(0, max)).padStart(digits, "0");
}
