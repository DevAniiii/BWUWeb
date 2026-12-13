import { Types } from "mongoose";

/**
 * Document → DTO conversion primitives.
 *
 * DTOs carry ISO-8601 strings rather than `Date` objects because a `Date` has no
 * representation in JSON: `JSON.stringify` silently converts it to a string, so
 * the declared type and the wire type disagree and every consumer that trusts the
 * type is wrong. Converting explicitly here means the schema, the TypeScript type
 * and the bytes on the wire all agree.
 */

export function toIso(value: Date | string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  // Already a string: normalise through Date so an unexpected format is surfaced
  // as an invalid date rather than passed through unvalidated.
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** Same as `toIso` but for fields the DTO declares as non-nullable. */
export function requireIso(value: Date | string | number | null | undefined): string {
  return toIso(value) ?? new Date(0).toISOString();
}

export function toCalendarDate(value: Date | string | null | undefined): string | null {
  const iso = toIso(value);
  return iso === null ? null : iso.slice(0, 10);
}

/** ObjectId (or populated document, or string) → 24-character hex string. */
export function toId(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (value instanceof Types.ObjectId) return value.toHexString();
  if (typeof value === "object") {
    const candidate = value as { _id?: unknown; id?: unknown };
    if (candidate._id !== undefined) return toId(candidate._id);
    if (candidate.id !== undefined) return toId(candidate.id);
  }
  // A primitive reaching here (a number, or a plain string already handled above) is the
  // only case where a direct stringification is meaningful; anything else would produce
  // `[object Object]` as an identifier, which is worse than an empty one.
  return typeof value === "number" || typeof value === "boolean" ? String(value) : "";
}

export function toIdOrNull(value: unknown): string | null {
  const id = toId(value);
  return id.length === 0 ? null : id;
}

/**
 * A named reference for embedded display, or null when the reference was not
 * populated. Returning null rather than a placeholder keeps the client honest
 * about missing data instead of rendering `undefined`.
 */
export function toNamedRef(value: unknown): { id: string; code: string; name: string } | null {
  if (!value || typeof value !== "object") return null;
  const doc = value as { _id?: unknown; code?: unknown; name?: unknown; title?: unknown };
  const id = toId(doc._id ?? value);
  if (!id) return null;
  return {
    id,
    code: typeof doc.code === "string" ? doc.code : id.slice(-6),
    name:
      typeof doc.name === "string"
        ? doc.name
        : typeof doc.title === "string"
          ? doc.title
          : "",
  };
}

export function toUserRef(
  value: unknown,
): { id: string; name: string; email: string | null; photoUrl: string | null } | null {
  if (!value || typeof value !== "object") return null;
  const doc = value as {
    _id?: unknown;
    fullName?: unknown;
    name?: unknown;
    email?: unknown;
    photoUrl?: unknown;
  };
  const id = toId(doc._id ?? value);
  if (!id) return null;
  const name = typeof doc.fullName === "string" ? doc.fullName : typeof doc.name === "string" ? doc.name : "";
  return {
    id,
    name,
    email: typeof doc.email === "string" ? doc.email : null,
    photoUrl: typeof doc.photoUrl === "string" ? doc.photoUrl : null,
  };
}

/** Mongoose subdocument id → string, used for embedded references. */
export function mapIds(values: readonly unknown[] | undefined): string[] {
  return (values ?? []).map((value) => toId(value)).filter((id) => id.length > 0);
}

/**
 * Truncates free text for storage in an audit entry. Change records must describe
 * what happened without becoming a second copy of the record.
 */
export function truncateForAudit(value: unknown, maxLength = 500): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return value.length > maxLength ? `${value.slice(0, maxLength)}…` : value;
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if (Array.isArray(value)) return value.slice(0, 20).map((item) => truncateForAudit(item, maxLength));
    const objectId = value as { toHexString?: () => string };
    if (typeof objectId.toHexString === "function") return objectId.toHexString();
    return value;
  }
  return value;
}
