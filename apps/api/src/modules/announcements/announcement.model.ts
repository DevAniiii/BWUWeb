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

/**
 * Announcements, and the materialised audience token that makes the viewer feed
 * an index-only query.
 *
 * ## Why `audienceKey` exists
 *
 * An announcement is targeted on two independent dimensions: *who* (`audience`)
 * and *where* (`scopeType` + `scopeId`). Resolving that at read time would mean,
 * for every announcement on the page, joining the viewer against departments,
 * programmes, batches, sections, offerings and assignments to decide whether the
 * document applies to them. That is five collections per listing and it is not
 * indexable — the query would become "load the whole published set, then filter in
 * memory", which silently degrades as the institution grows.
 *
 * Instead the target is **materialised at write time** into a single string,
 * `audienceKey`, and the viewer's applicable tokens are derived **once per
 * request**. The feed is then an indexed `$or` over equality matches:
 *
 *     { state: 'published',
 *       $or: [ { audience: 'institution', audienceKey: { $in: ['institution', ...] } },
 *              { audience: 'students',    audienceKey: { $in: ['student', ...] } } ] }
 *
 * Token grammar:
 *
 *     audienceToken                          scopeType === 'none'
 *     audienceToken + ':' + scopeType + ':' + scopeId
 *
 * where `audienceToken` is `institution | student | faculty | administrator`.
 * The audience is part of the token on purpose: without it, an announcement
 * restricted to students and scoped to section A would also match a faculty member
 * who teaches a subject to that section, because both carry `section:A`.
 *
 * The compound index `{ audience: 1, audienceKey: 1, publishedAt: -1 }` is what an
 * `$or` of `{ audience, audienceKey }` pairs uses: `audience` is the index prefix,
 * `audienceKey` an equality within it, and `publishedAt` supplies the sort order.
 */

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
  /** Materialised, indexed audience token — see the module comment above. */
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
    /** Null means "never expires"; a set value removes the item from every feed. */
    expiresAt: { type: Date, default: null },
    attachmentUrl: { type: String, default: null, trim: true, maxlength: 2048 },
    audienceKey: { type: String, required: true, maxlength: 120, index: false },

    ...actorFields,
    ...archiveFields,
  },
  baseSchemaOptions,
);

// Administrator list and the public feed ordered by publication time.
announcementSchema.index({ state: 1, publishedAt: -1 }, { name: "state_published_desc" });
// The viewer feed: audience prefix, audience-token equality, then the sort.
announcementSchema.index(
  { audience: 1, audienceKey: 1, publishedAt: -1 },
  { name: "audience_key_published" },
);
// "Everything published against this offering/programme/section" — the drill-down.
announcementSchema.index({ scopeType: 1, scopeId: 1, state: 1 }, { name: "scope_state" });
// Pinned-first ordering; `pinned: -1` puts true before false.
announcementSchema.index({ pinned: -1, publishedAt: -1 }, { name: "pinned_published" });
// The expiry sweep and the "not expired" predicate on every feed query.
announcementSchema.index({ expiresAt: 1 }, { name: "expires_at" });

export const AnnouncementModel = model<AnnouncementFields>(
  "Announcement",
  announcementSchema,
  COLLECTIONS.announcements,
);

/**
 * Read receipts.
 *
 * A separate collection rather than a `readBy: [ObjectId]` array on the
 * announcement, for two reasons that both bite at scale:
 *
 *  - an announcement to the whole institution would have one document growing to
 *    tens of thousands of entries, and MongoDB rewrites the whole document on every
 *    read — a marker that costs O(readers) and eventually exceeds the 16 MB
 *    document limit;
 *  - "how many people have read this?" becomes a count on an indexed foreign key
 *    rather than an array scan.
 *
 * The cost is one extra batched query per feed page: `announcementId: { $in: ids }`
 * on the unique `{ announcementId, userId }` index, resolved with a single query
 * regardless of page size.
 */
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
  // No timestamps on a receipt: `readAt` is the event instant and a second
  // `createdAt` would only invite two answers to the same question.
  { ...baseSchemaOptions, timestamps: false },
);

// The database-level guarantee that a read marker cannot be duplicated, and the
// index the batched "which of these have I read?" query resolves against.
announcementReadSchema.index(
  { announcementId: 1, userId: 1 },
  { unique: true, name: "uniq_announcement_user" },
);
// "My unread count" / "my read items", used by the badge and the audit trail.
announcementReadSchema.index({ userId: 1, readAt: -1 }, { name: "user_read_at" });

export const AnnouncementReadModel = model<AnnouncementReadFields>(
  "AnnouncementRead",
  announcementReadSchema,
  COLLECTIONS.announcementReads,
);

/** Audience token used when the announcement is not narrowed to a role or scope. */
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

/**
 * The single token stored on the document. Pure and exported so the service and
 * its tests agree on exactly one implementation of the grammar.
 */
export function buildAudienceKey(input: {
  readonly audience: AnnouncementFields["audience"];
  readonly scopeType: AnnouncementFields["scopeType"];
  readonly scopeId: string | null | undefined;
}): string {
  const token = audienceTokenOf(input.audience);
  if (input.scopeType === "none" || !input.scopeId) return token;
  return `${token}:${input.scopeType}:${input.scopeId}`;
}

/**
 * Every token a viewer can match, derived once per request.
 *
 * `scopeTokens` are the viewer's own memberships in the form
 * `<scopeType>:<scopeId>`; this function expands them across every audience token
 * the viewer legitimately holds. A student therefore matches `student`, plus
 * `institution` and `student` for each of their scopes — but never a `faculty`
 * token, so role-restricted announcements cannot leak.
 */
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
