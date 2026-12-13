import { Schema, model } from "mongoose";

import {
  ANNOUNCEMENT_AUDIENCES,
  ANNOUNCEMENT_PRIORITIES,
  ANNOUNCEMENT_SCOPE_TYPES,
  ANNOUNCEMENT_STATES,
} from "@ams/contracts";

import {
  COLLECTIONS,
  actorFields,
  archiveFields,
  baseSchemaOptions,
  type ActorFields,
  type ArchiveFields,
  type TimestampFields,
  type Types,
} from "../../infra/db/schema-conventions.js";


export interface AnnouncementFields extends ActorFields, ArchiveFields, TimestampFields {
  title: string;
  body: string;
  audience: "institution" | "students" | "faculty" | "administrators";
  scopeType: "none" | "department" | "programme" | "batch" | "section" | "course_offering";
  scopeId: Types.ObjectId | null;
  priority: "normal" | "important" | "urgent";
  state: "draft" | "published" | "archived";
  pinned: boolean;
  publishedAt: Date | null;
  publishedByUserId: Types.ObjectId | null;
  expiresAt: Date | null;
  attachmentUrl: string | null;
  audienceKey: string;
}

const announcementSchema = new Schema<AnnouncementFields>(
  {
    title: { type: String, required: true, trim: true, minlength: 4, maxlength: 180 },
    body: { type: String, required: true, trim: true, minlength: 10, maxlength: 20000 },
    audience: {
      type: String,
      required: true,
      enum: ANNOUNCEMENT_AUDIENCES as unknown as string[],
      default: "institution",
    },
    scopeType: {
      type: String,
      required: true,
      enum: ANNOUNCEMENT_SCOPE_TYPES as unknown as string[],
      default: "none",
    },
    scopeId: { type: "ObjectId", default: null },
    priority: {
      type: String,
      required: true,
      enum: ANNOUNCEMENT_PRIORITIES as unknown as string[],
      default: "normal",
    },
    state: {
      type: String,
      required: true,
      enum: ANNOUNCEMENT_STATES as unknown as string[],
      default: "draft",
    },
    pinned: { type: Boolean, required: true, default: false },
    publishedAt: { type: Date, default: null },
    publishedByUserId: { type: "ObjectId", ref: "User", default: null },
    expiresAt: { type: Date, default: null },
    attachmentUrl: { type: String, default: null, trim: true, maxlength: 2048 },
    audienceKey: { type: String, required: true, maxlength: 120, index: false },

    ...actorFields,
    ...archiveFields,
  },
  baseSchemaOptions,
);

announcementSchema.index({ state: 1, publishedAt: -1 }, { name: "state_published_desc" });
announcementSchema.index(
  { audience: 1, audienceKey: 1, publishedAt: -1 },
  { name: "audience_key_published" },
);
announcementSchema.index({ scopeType: 1, scopeId: 1, state: 1 }, { name: "scope_state" });
announcementSchema.index({ pinned: -1, publishedAt: -1 }, { name: "pinned_published" });
announcementSchema.index({ expiresAt: 1 }, { name: "expires_at" });

export const AnnouncementModel = model<AnnouncementFields>(
  "Announcement",
  announcementSchema,
  COLLECTIONS.announcements,
);

export interface AnnouncementReadFields {
  announcementId: Types.ObjectId;
  userId: Types.ObjectId;
  readAt: Date;
}

const announcementReadSchema = new Schema<AnnouncementReadFields>(
  {
    announcementId: { type: "ObjectId", ref: "Announcement", required: true },
    userId: { type: "ObjectId", ref: "User", required: true },
    readAt: { type: Date, required: true, default: () => new Date() },
  },
  { ...baseSchemaOptions, timestamps: false },
);

announcementReadSchema.index(
  { announcementId: 1, userId: 1 },
  { unique: true, name: "uniq_announcement_user" },
);
announcementReadSchema.index({ userId: 1, readAt: -1 }, { name: "user_read_at" });

export const AnnouncementReadModel = model<AnnouncementReadFields>(
  "AnnouncementRead",
  announcementReadSchema,
  COLLECTIONS.announcementReads,
);

export const INSTITUTION_AUDIENCE_TOKEN = "institution";

const AUDIENCE_TOKENS: Record<AnnouncementFields["audience"], string> = {
  institution: INSTITUTION_AUDIENCE_TOKEN,
  students: "student",
  faculty: "faculty",
  administrators: "administrator",
};

export function audienceTokenOf(audience: AnnouncementFields["audience"]): string {
  return AUDIENCE_TOKENS[audience];
}

export function buildAudienceKey(input: {
  readonly audience: AnnouncementFields["audience"];
  readonly scopeType: AnnouncementFields["scopeType"];
  readonly scopeId: string | null | undefined;
}): string {
  const token = audienceTokenOf(input.audience);
  if (input.scopeType === "none" || !input.scopeId) return token;
  return `${token}:${input.scopeType}:${input.scopeId}`;
}

export function buildViewerTokens(input: {
  readonly audienceTokens: readonly string[];
  readonly scopeTokens: readonly string[];
}): string[] {
  const tokens = new Set<string>();
  for (const audience of input.audienceTokens) {
    tokens.add(audience);
    for (const scope of input.scopeTokens) tokens.add(`${audience}:${scope}`);
  }
  return [...tokens];
}
