import { z } from "zod";

import { sortDirectionSchema } from "./enums.js";

/**
 * Reusable primitives shared by every request and response schema.
 *
 * Keeping them here means field-level rules (identifier shape, string length
 * limits, pagination bounds) are defined exactly once. That matters for
 * security: if a limit exists in the contract, both the API validator and the
 * form validator reject the same input, so there is no second, weaker path into
 * the database.
 */

/**
 * A boolean supplied through a query string.
 *
 * ## Why `z.coerce.boolean()` is wrong here
 *
 * `Boolean("false")` is `true`, because every non-empty string is truthy. A request with
 * `?unreadOnly=false` was therefore read as "unread only", and the endpoint returned an empty
 * list while the database held thirteen records — a bug that looks like missing data rather
 * than a parsing mistake.
 *
 * This parses the literal spellings a client actually sends, and rejects anything else so a
 * typo surfaces as a validation error instead of silently flipping to `true`.
 */
export const booleanQueryParamSchema = z
  .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
  .transform((value) => value === true || value === "true" || value === "1");

export const objectIdSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{24}$/, "Expected a 24-character hexadecimal identifier");

/** A calendar day in `YYYY-MM-DD`, interpreted in the institution's timezone. */
export const calendarDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected a date in YYYY-MM-DD format");

/** An absolute instant, always transmitted as UTC ISO-8601. */
export const instantSchema = z.iso.datetime({ offset: true });

/** A wall-clock time of day in `HH:mm`, used for class period boundaries. */
export const clockTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected a 24-hour time in HH:mm format");

const trimmed = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min, `Must be at least ${min} character${min === 1 ? "" : "s"}`)
    .max(max, `Must be at most ${max} characters`);

export const shortTextSchema = trimmed(1, 80);
export const nameSchema = trimmed(1, 120);
export const mediumTextSchema = trimmed(1, 300);
export const longTextSchema = trimmed(1, 5000);
export const reasonSchema = trimmed(3, 500);

export const emailSchema = z.email().trim().toLowerCase().max(254);

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^[+0-9()\- ]{6,20}$/, "Enter a valid phone number");

/**
 * Password policy. Length is the dominant factor in resisting offline cracking,
 * so the floor is 12 characters for accounts that can reach academic records.
 * A small deny-list blocks the passwords that appear first in every credential
 * dump; it is not a substitute for the length requirement.
 */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 200;

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`)
  .refine((value) => /[a-z]/.test(value), "Include at least one lowercase letter")
  .refine((value) => /[A-Z]/.test(value), "Include at least one uppercase letter")
  .refine((value) => /[0-9]/.test(value), "Include at least one digit")
  .refine(
    (value) => !COMMON_PASSWORDS.has(value.toLowerCase()),
    "This password is too common; choose something unique",
  );

const COMMON_PASSWORDS = new Set([
  "password1234",
  "passwordpassword",
  "qwertyuiop123",
  "administrator1",
  "letmein12345",
  "welcome12345",
  "university123",
  "student12345",
  "changeme1234",
  "abcd1234abcd",
]);

/** Maximum page size. Bounded so no endpoint can be turned into a table scan. */
export const MAX_PAGE_SIZE = 200;
export const DEFAULT_PAGE_SIZE = 25;

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});

export const sortQuerySchema = z.object({
  sortBy: z.string().trim().min(1).max(64).optional(),
  sortDir: sortDirectionSchema.default("desc"),
});

export const searchQuerySchema = z.object({
  search: z.string().trim().min(1).max(120).optional(),
});

export const listQuerySchema = paginationQuerySchema.merge(sortQuerySchema).merge(searchQuerySchema);
export type ListQuery = z.infer<typeof listQuerySchema>;

/** Cursor-free pagination metadata returned alongside every list response. */
export const paginationMetaSchema = z.object({
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  total: z.number().int().min(0),
  totalPages: z.number().int().min(0),
  hasNextPage: z.boolean(),
  hasPreviousPage: z.boolean(),
});
export type PaginationMeta = z.infer<typeof paginationMetaSchema>;

/**
 * Builds the standard `meta` block for a paginated response.
 * `totalPages` is at least 1 for an empty collection so the UI can render
 * "page 1 of 1" rather than an undefined range.
 */
export function buildPaginationMeta(page: number, pageSize: number, total: number): PaginationMeta {
  const totalPages = total === 0 ? 1 : Math.ceil(total / pageSize);
  return {
    page,
    pageSize,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPreviousPage: page > 1,
  };
}

/**
 * Percentage with a fixed precision, returned as a number rather than a
 * pre-formatted string so clients keep control of locale formatting.
 * Returns `null` when the denominator is zero: "no classes held yet" is not 0%.
 */
export function computePercentage(numerator: number, denominator: number, precision = 1): number | null {
  if (denominator <= 0) return null;
  const factor = 10 ** precision;
  return Math.round((numerator / denominator) * 100 * factor) / factor;
}

/** Normalises free-text search input before it reaches a text index. */
export function normaliseSearchTerm(term: string): string {
  return term.trim().replace(/\s+/g, " ").slice(0, 120);
}
