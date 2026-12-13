import { Schema, model } from "mongoose";

import { NOTIFICATION_PRIORITIES, NOTIFICATION_TYPES, REMINDER_STAGES } from "@ams/contracts";

import {
  COLLECTIONS,
  baseSchemaOptions,
  type TimestampFields,
  type Types,
} from "../../infra/db/schema-conventions.js";

/**
 * Notifications.
 *
 * Deliveries are durable MongoDB records rather than ephemeral cache entries: a
 * student must still see "your CT-1 marks were published" a week later, after any
 * cache has been evicted. Redis is used only to memoise the unread count.
 *
 * ## Why expiry is a separate field rather than a schema `expires` option
 *
 * A MongoDB TTL index is created once, with a fixed `expireAfterSeconds`, and it
 * cannot read `institutional_settings.retention.notificationRetentionDays` — index
 * metadata is not a query. Modelling retention as a TTL on `createdAt` would
 * therefore hard-code a number that the institution is allowed to change, and the
 * change would silently not take effect.
 *
 * Instead every document carries an `expiresAt` computed at insert time from the
 * retention setting, and the TTL index uses `expireAfterSeconds: 0`, which means
 * "delete at the instant stored in the field". Changing the setting then affects
 * every notification written afterwards, which is the honest semantics: it is a
 * retention *policy*, not a retroactive rewrite of history. `purgeExpired()` also
 * exists because a TTL monitor runs roughly once a minute and the unread count
 * must not count a document that is about to disappear.
 *
 * ## Why `dedupeKey` is a partial unique index
 *
 * "Your attendance in CS301 is below the requirement" must be delivered once per
 * student per offering per scan. The queue's at-least-once delivery means the
 * shortage scan can legitimately run twice, so the collapse has to be a database
 * guarantee: the unique index on `{ userId, dedupeKey }`, restricted to documents
 * where `dedupeKey` is a string, makes the duplicate insert fail, and the service
 * treats that failure as success. Without the partial filter, the countless
 * notifications with a null key would all collide on `{ userId, null }`.
 *
 * ## Indexes
 *
 *  - `{ userId: 1, read: 1, createdAt: -1 }` — the list with its unread filter and
 *    the unread count, both of which are an equality on `userId` (plus `read`)
 *    followed by the sort.
 *  - `{ userId: 1, createdAt: -1 }` — the unfiltered list, newest first.
 *  - `{ userId: 1, dedupeKey: 1 }` unique/partial — duplicate collapse.
 *  - `{ expiresAt: 1 }` TTL — retention.
 */

export interface NotificationFields extends TimestampFields {
  userId: Types.ObjectId;
  type: string;
  priority: "low" | "normal" | "high";
  title: string;
  body: string;
  /** App-relative route, validated before persisting. Never an absolute URL. */
  link: string | null;
  read: boolean;
  readAt: Date | null;
  refType: string | null;
  refId: Types.ObjectId | null;
  /**
   * The scheduled class occurrence this notification is about, when it concerns a class.
   *
   * Separate from `refId` because a reminder is about *three* things at once — the
   * occurrence, the attendance session and the faculty member's obligation — and collapsing
   * them into one polymorphic pair would make "which reminders exist for this class?"
   * unanswerable without a scan.
   */
  occurrenceId: Types.ObjectId | null;
  /** The attendance session, when one exists (typically a draft that was abandoned). */
  attendanceSessionId: Types.ObjectId | null;
  /** Which escalation this is. Null for notifications that are not reminders. */
  reminderStage: string | null;
  /**
   * When the underlying task stopped being outstanding.
   *
   * Deliberately separate from `readAt`. A notification can be resolved-but-unread (attendance
   * was submitted before the faculty member looked) or read-but-unresolved (they saw the
   * reminder and did nothing). Collapsing the two would make the unread badge lie.
   */
  resolvedAt: Date | null;
  /** Collapses a repeat of the same alert; null when the notification is unique. */
  dedupeKey: string | null;
  /** Set from the retention setting at insert; the TTL index deletes on this. */
  expiresAt: Date;
}

const notificationSchema = new Schema<NotificationFields>(
  {
    userId: { type: "ObjectId", ref: "User", required: true },
    type: {
      type: String,
      required: true,
      enum: NOTIFICATION_TYPES as unknown as string[],
    },
    priority: {
      type: String,
      required: true,
      enum: NOTIFICATION_PRIORITIES as unknown as string[],
      default: "normal",
    },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    body: { type: String, required: true, trim: true, maxlength: 2000 },
    link: { type: String, default: null, maxlength: 512 },
    read: { type: Boolean, required: true, default: false },
    readAt: { type: Date, default: null },
    refType: { type: String, default: null, maxlength: 64 },
    refId: { type: "ObjectId", default: null },
    /**
     * Attendance monitoring.
     *
     * Kept as first-class fields rather than encoded in `refType`/`refId` because they answer
     * three different questions — which class, which register, which escalation — and the
     * monitoring service queries each of them independently.
     */
    occurrenceId: { type: "ObjectId", ref: "ClassOccurrence", default: null },
    attendanceSessionId: { type: "ObjectId", ref: "AttendanceSession", default: null },
    reminderStage: { type: String, default: null, enum: [...REMINDER_STAGES, null] as unknown as string[] },
    resolvedAt: { type: Date, default: null },
    dedupeKey: { type: String, default: null, maxlength: 200 },
    expiresAt: { type: Date, required: true },
  },
  baseSchemaOptions,
);

notificationSchema.index({ userId: 1, read: 1, createdAt: -1 }, { name: "user_read_created" });
notificationSchema.index({ userId: 1, createdAt: -1 }, { name: "user_created" });
notificationSchema.index(
  { userId: 1, dedupeKey: 1 },
  {
    unique: true,
    partialFilterExpression: { dedupeKey: { $type: "string" } },
    name: "uniq_user_dedupe",
  },
);
notificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "ttl_expires_at" });

/**
 * The monitoring service's lookups.
 *
 * `dedupeKey` already carries a unique partial index, and the monitoring service derives
 * that key from `(recipient, occurrence, stage)`. So the database — not Redis — is the final
 * guarantee that a faculty member is never told twice about the same class at the same
 * escalation. These two indexes serve the queries that *find* reminders rather than prevent
 * them: "everything outstanding for this person" and "which stage has already gone out for
 * this class".
 */
notificationSchema.index(
  { userId: 1, resolvedAt: 1, createdAt: -1 },
  { name: "user_resolved_created" },
);
notificationSchema.index(
  { occurrenceId: 1, reminderStage: 1 },
  { name: "occurrence_stage", partialFilterExpression: { occurrenceId: { $type: "objectId" } } },
);

export const NotificationModel = model<NotificationFields>(
  "Notification",
  notificationSchema,
  COLLECTIONS.notifications,
);

/**
 * True when a link is safe to hand back to the browser as an in-app route.
 *
 * A notification link is rendered into an `href`. Accepting an absolute URL would
 * turn the notification feed into an open redirect (`https://evil.example/login`)
 * and, for a `javascript:` or `data:` URL, a stored-XSS vector that needs no
 * authentication to plant — any code path that can write a notification could
 * execute script in the portal's origin.
 *
 * The rule is deliberately allow-list shaped: a single leading `/`, no `//`
 * (protocol-relative), no `\` (which some browsers normalise to `/`), and no
 * scheme prefix. Anything else is rejected rather than sanitised, because a
 * silently rewritten link is worse than a refused one.
 */
export function isSafeAppLink(link: string): boolean {
  if (typeof link !== "string" || link.length === 0 || link.length > 512) return false;
  if (!link.startsWith("/")) return false;
  if (link.startsWith("//") || link.startsWith("/\\")) return false;
  if (link.includes("\\")) return false;
  // A scheme cannot be present once the value starts with a single slash, but the
  // check is kept explicit so the rule survives a future change to the prefix.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(link)) return false;
  // Control characters (including newlines) have no place in a route.
  for (const character of link) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}
