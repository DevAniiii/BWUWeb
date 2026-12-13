import { z } from "zod";

import { notificationPrioritySchema, notificationTypeSchema } from "./common/enums.js";
import { booleanQueryParamSchema, instantSchema, listQuerySchema, objectIdSchema } from "./common/primitives.js";


export const notificationDtoSchema = z.object({
  id: objectIdSchema,
  type: notificationTypeSchema,
  priority: notificationPrioritySchema,
  title: z.string(),
  body: z.string(),
  link: z.string().nullable(),
  read: z.boolean(),
  readAt: instantSchema.nullable(),
  refType: z.string().nullable(),
  refId: objectIdSchema.nullable(),
  createdAt: instantSchema,
});
export type NotificationDto = z.infer<typeof notificationDtoSchema>;

export const notificationUnreadCountSchema = z.object({
  unread: z.number().int().min(0),
  byType: z.record(notificationTypeSchema, z.number().int().min(0)).optional(),
});
export type NotificationUnreadCount = z.infer<typeof notificationUnreadCountSchema>;

export const listNotificationsQuerySchema = listQuerySchema.extend({
  sortBy: z.enum(["createdAt", "priority"]).default("createdAt"),
  unreadOnly: booleanQueryParamSchema.default(false),
  type: notificationTypeSchema.optional(),
});
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

export const markNotificationsReadRequestSchema = z.object({
  notificationIds: z.array(objectIdSchema).min(1).max(500).optional(),
});
export type MarkNotificationsReadRequest = z.infer<typeof markNotificationsReadRequestSchema>;

export const markNotificationsReadResponseSchema = z.object({
  updated: z.number().int().min(0),
  unread: z.number().int().min(0),
});

export const notificationIntentSchema = z.object({
  userIds: z.array(objectIdSchema).min(1).max(5000),
  type: notificationTypeSchema,
  priority: notificationPrioritySchema.default("normal"),
  title: z.string().trim().min(1).max(180),
  body: z.string().trim().min(1).max(2000),
  link: z.string().max(512).nullable().default(null),
  refType: z.string().max(64).nullable().default(null),
  refId: objectIdSchema.nullable().default(null),
  dedupeKey: z.string().max(200).nullable().default(null),
});
export type NotificationIntent = z.infer<typeof notificationIntentSchema>;

export const BROADCAST_AUDIENCES = ["students", "faculty", "everyone"] as const;
export const broadcastAudienceSchema = z.enum(BROADCAST_AUDIENCES);
export type BroadcastAudience = z.infer<typeof broadcastAudienceSchema>;

export const broadcastTargetSchema = z
  .object({
    audience: broadcastAudienceSchema.default("students"),
    departmentId: objectIdSchema.nullable().default(null),
    programmeId: objectIdSchema.nullable().default(null),
    batchId: objectIdSchema.nullable().default(null),
    sectionId: objectIdSchema.nullable().default(null),
    termId: objectIdSchema.nullable().default(null),
  })
  .refine(
    (value) =>
      [value.departmentId, value.programmeId, value.batchId, value.sectionId].some(
        (candidate) => candidate !== null,
      ),
    {
      message: "Choose at least one group — a broadcast must not reach the whole institution by accident",
      path: ["departmentId"],
    },
  );
export type BroadcastTarget = z.infer<typeof broadcastTargetSchema>;

export const broadcastNotificationRequestSchema = z.object({
  target: broadcastTargetSchema,
  title: z.string().trim().min(3).max(180),
  body: z.string().trim().min(3).max(2000),
  priority: notificationPrioritySchema.default("normal"),
  link: z.string().trim().max(512).nullable().default(null),
});
export type BroadcastNotificationRequest = z.infer<typeof broadcastNotificationRequestSchema>;

export const broadcastNotificationResponseSchema = z.object({
  recipients: z.number().int().min(0),
  delivered: z.number().int().min(0),
  queued: z.boolean(),
});
export type BroadcastNotificationResponse = z.infer<typeof broadcastNotificationResponseSchema>;

export const broadcastPreviewSchema = z.object({
  students: z.number().int().min(0),
  faculty: z.number().int().min(0),
  total: z.number().int().min(0),
});
export type BroadcastPreview = z.infer<typeof broadcastPreviewSchema>;
