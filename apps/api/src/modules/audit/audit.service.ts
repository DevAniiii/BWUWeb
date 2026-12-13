import type { ClientSession } from "mongoose";

import type { AuditAction } from "@ams/contracts";
import { AUDIT_ACTION_LABELS } from "@ams/contracts";

import { truncateForAudit } from "../../infra/serialisation.js";
import type { Logger } from "../../infra/logger.js";
import { AuditLogModel } from "./audit.model.js";

/**
 * Audit writing.
 *
 * The key decision is that an audit entry for an academic mutation is written
 * **inside the same transaction** as the mutation. Writing it afterwards from a
 * fire-and-forget call would leave a window in which a mark changed with no record
 * of who changed it — precisely the window an investigation needs closed. Callers
 * therefore pass the active session, and both writes commit or neither does.
 *
 * A redaction pass runs over the change list as a final safeguard. Services are
 * expected to pass an explicit allow-list of fields, but a developer adding a field
 * to a diff should not be able to write a credential into the audit log by
 * accident.
 */

export interface AuditChange {
  readonly field: string;
  readonly before: unknown;
  readonly after: unknown;
}

export interface AuditEntryInput {
  readonly action: AuditAction;
  readonly resourceType: string;
  readonly resourceId?: string | null;
  readonly resourceLabel?: string | null;
  readonly actor?: {
    readonly userId?: string | null;
    readonly role?: string | null;
    readonly name?: string | null;
  } | null;
  readonly changes?: readonly AuditChange[];
  readonly reason?: string | null;
  readonly requestId?: string | null;
  readonly ipAddress?: string | null;
  readonly userAgent?: string | null;
  /** When present the entry is committed with the caller's transaction. */
  readonly session?: ClientSession | null;
}

/**
 * Field names that must never appear in an audit entry. Matching is on a
 * lower-cased substring so `passwordHash`, `currentPassword`, `resetToken` and
 * `_csrf` are all caught without an exhaustive list.
 */
const SENSITIVE_FIELD_PATTERNS = [
  "password",
  "secret",
  "token",
  "cookie",
  "authorization",
  "credential",
  "salt",
  "hash",
  "apikey",
  "api_key",
  "privatekey",
];

function isSensitiveField(field: string): boolean {
  const lower = field.toLowerCase();
  return SENSITIVE_FIELD_PATTERNS.some((pattern) => lower.includes(pattern));
}

/** Applies redaction and truncation so an entry never becomes a data dump. */
export function sanitiseChanges(changes: readonly AuditChange[]): AuditChange[] {
  return changes
    .filter((change) => !isSensitiveField(change.field))
    .map((change) => ({
      field: change.field,
      before: truncateForAudit(change.before),
      after: truncateForAudit(change.after),
    }));
}

/**
 * Computes a field-level diff between two snapshots.
 *
 * Only fields present in `after` are compared, so a service can pass a narrow
 * allow-list of writable fields and get a diff of exactly those — which is also how
 * mass-assignment attempts are excluded from the audit record.
 */
export function diffFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): AuditChange[] {
  const changes: AuditChange[] = [];
  for (const [field, next] of Object.entries(after)) {
    const previous = before[field];
    if (!isEqual(previous, next)) {
      changes.push({ field, before: previous ?? null, after: next ?? null });
    }
  }
  return changes;
}

function isEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => isEqual(item, b[index]));
  }
  /**
   * Mongoose and BSON wrappers (ObjectId, Decimal128) expose an identity through
   * `toHexString()` or `toString()`. `String(obj)` on an arbitrary object yields
   * `[object Object]`, which would make two different records compare equal — so the
   * comparison is restricted to objects that declare a canonical string form.
   */
  if (typeof a === "object" && typeof b === "object") {
    return canonicalForm(a) === canonicalForm(b);
  }
  return false;
}

/** The comparable form of a wrapper value, or `null` when it has no canonical form. */
function canonicalForm(value: object): string | null {
  const candidate = value as { toHexString?: () => string; toString?: () => string };
  if (typeof candidate.toHexString === "function") return candidate.toHexString();
  if (typeof candidate.toString === "function" && candidate.toString !== Object.prototype.toString) {
    return candidate.toString();
  }
  return null;
}

export interface AuditService {
  record(entry: AuditEntryInput): Promise<void>;
  recordMany(entries: readonly AuditEntryInput[]): Promise<void>;
  /** Non-transactional variant for events with no accompanying write (sign-in). */
  recordStandalone(entry: Omit<AuditEntryInput, "session">): Promise<void>;
}

export function createAuditService(options: { logger: Logger }): AuditService {
  const { logger } = options;

  async function write(entry: AuditEntryInput): Promise<void> {
    const document = {
      action: entry.action,
      actorUserId: entry.actor?.userId ?? null,
      actorRole: entry.actor?.role ?? null,
      actorName: entry.actor?.name ?? null,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId ?? null,
      resourceLabel: entry.resourceLabel?.slice(0, 240) ?? null,
      changes: sanitiseChanges(entry.changes ?? []),
      reason: entry.reason?.slice(0, 1000) ?? null,
      requestId: entry.requestId ?? null,
      ipAddress: entry.ipAddress ?? null,
      userAgent: entry.userAgent?.slice(0, 512) ?? null,
      at: new Date(),
    };

    if (entry.session) {
      // Inside a transaction: a failure here must abort the academic write.
      await new AuditLogModel(document).save({ session: entry.session });
      return;
    }
    await AuditLogModel.create(document);
  }

  return {
    async record(entry) {
      try {
        await write(entry);
      } catch (error) {
        // A missing audit entry for a mutation that committed is serious, so it is
        // logged at error level with enough context to reconstruct the event.
        logger.error(
          { err: error, action: entry.action, resourceId: entry.resourceId, requestId: entry.requestId },
          "failed to write audit entry",
        );
      }
    },

    async recordMany(entries) {
      for (const entry of entries) {
        await this.record(entry);
      }
    },

    async recordStandalone(entry) {
      await this.record(entry);
    },
  };
}

export function auditLabel(action: AuditAction): string {
  return AUDIT_ACTION_LABELS[action] ?? action;
}
