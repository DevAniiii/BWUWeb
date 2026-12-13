import { z } from "zod";

import {
  announcementAudienceSchema,
  announcementPrioritySchema,
  announcementScopeTypeSchema,
  announcementStateSchema,
} from "./common/enums.js";
import { booleanQueryParamSchema, instantSchema, listQuerySchema, objectIdSchema } from "./common/primitives.js";
import { namedRefOptionalSchema, userRefSchema } from "./common/dto.js";

/**
 * Announcement contracts.
 *
 * Targeting is two-dimensional on purpose. `audience` answers *who*, `scopeType`
 * + `scopeId` answer *where*: "all students in B.Tech CSE 2023" needs both
 * ("students" narrowed to one batch). Keeping them separate avoids an
 * ever-growing enumeration of combined values and lets the API build a single
 * indexed query per dimension.
 */

export const announcementDtoSchema = z.object({
  id: objectIdSchema,
  title: z.string(),
  body: z.string(),
  audience: announcementAudienceSchema,
  scopeType: announcementScopeTypeSchema,
  scope: namedRefOptionalSchema,
  priority: announcementPrioritySchema,
  state: announcementStateSchema,
  pinned: z.boolean(),
  publishedAt: instantSchema.nullable(),
  expiresAt: instantSchema.nullable(),
  /** True when the announcement is past its expiry and no longer listed. */
  isExpired: z.boolean(),
  createdBy: userRefSchema.nullable(),
  publishedBy: userRefSchema.nullable(),
  /** Whether the signed-in account has already read it (list endpoints only). */
  read: z.boolean().nullable(),
  attachmentUrl: z.string().nullable(),
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type AnnouncementDto = z.infer<typeof announcementDtoSchema>;

export const createAnnouncementRequestSchema = z
  .object({
    title: z.string().trim().min(4).max(180),
    body: z.string().trim().min(10).max(20000),
    audience: announcementAudienceSchema.default("institution"),
    scopeType: announcementScopeTypeSchema.default("none"),
    scopeId: objectIdSchema.nullable().default(null),
    priority: announcementPrioritySchema.default("normal"),
    pinned: z.boolean().default(false),
    expiresAt: instantSchema.nullable().optional(),
    /** Publish immediately, or keep as a draft for later. */
    publish: z.boolean().default(false),
    attachmentUrl: z.string().url().max(2048).nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.scopeType !== "none" && !value.scopeId) {
      ctx.addIssue({ code: "custom", path: ["scopeId"], message: "Select the target record" });
    }
    if (value.scopeType === "none" && value.scopeId) {
      ctx.addIssue({ code: "custom", path: ["scopeId"], message: "Remove the target record" });
    }
  });
export type CreateAnnouncementRequest = z.infer<typeof createAnnouncementRequestSchema>;

export const updateAnnouncementRequestSchema = z
  .object({
    title: z.string().trim().min(4).max(180).optional(),
    body: z.string().trim().min(10).max(20000).optional(),
    audience: announcementAudienceSchema.optional(),
    scopeType: announcementScopeTypeSchema.optional(),
    scopeId: objectIdSchema.nullable().optional(),
    priority: announcementPrioritySchema.optional(),
    pinned: z.boolean().optional(),
    expiresAt: instantSchema.nullable().optional(),
    attachmentUrl: z.string().url().max(2048).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No changes supplied" });
export type UpdateAnnouncementRequest = z.infer<typeof updateAnnouncementRequestSchema>;

export const listAnnouncementsQuerySchema = listQuerySchema.extend({
  sortBy: z.enum(["publishedAt", "createdAt", "priority"]).default("publishedAt"),
  audience: announcementAudienceSchema.optional(),
  state: announcementStateSchema.optional(),
  scopeType: announcementScopeTypeSchema.optional(),
  scopeId: objectIdSchema.optional(),
  pinnedFirst: booleanQueryParamSchema.default(true),
  includeExpired: booleanQueryParamSchema.default(false),
});
export type ListAnnouncementsQuery = z.infer<typeof listAnnouncementsQuerySchema>;

export const markAnnouncementReadRequestSchema = z.object({
  announcementIds: z.array(objectIdSchema).min(1).max(200),
});
export type MarkAnnouncementReadRequest = z.infer<typeof markAnnouncementReadRequestSchema>;
