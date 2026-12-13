import { Schema, model } from "mongoose";

import { NOTIFICATION_PRIORITIES, NOTIFICATION_TYPES, REMINDER_STAGES } from "@ams/contracts";

import {
  COLLECTIONS,
  baseSchemaOptions,
  type TimestampFields,
  type Types,
} from "../../infra/db/schema-conventions.js";


export interface NotificationFields extends TimestampFields {
  userId: Types.ObjectId;
  type: string;
  priority: "low" | "normal" | "high";
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  readAt: Date | null;
  refType: string | null;
  refId: Types.ObjectId | null;
  occurrenceId: Types.ObjectId | null;
  attendanceSessionId: Types.ObjectId | null;
  reminderStage: string | null;
  resolvedAt: Date | null;
  dedupeKey: string | null;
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

export function isSafeAppLink(link: string): boolean {
  if (typeof link !== "string" || link.length === 0 || link.length > 512) return false;
  if (!link.startsWith("/")) return false;
  if (link.startsWith("//") || link.startsWith("/\\")) return false;
  if (link.includes("\\")) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(link)) return false;
  for (const character of link) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}
