import { z } from "zod";

import { notificationPrioritySchema, notificationTypeSchema } from "./common/enums.js";
import { booleanQueryParamSchema, instantSchema, listQuerySchema, objectIdSchema } from "./common/primitives.js";

/**
 * Notification contracts.
 *
 * Deliveries are durable MongoDB records, not ephemeral Redis entries: a student
 * must still see "your CT-1 marks were published" a week later, after any cache
 * has been evicted. Redis is used only to memoise the unread count, which is the
 * one value read on every page load and which is safe to recompute from Mongo.
 *
 * There is deliberately no WebSocket or SSE channel. Polling the unread count on
 * navigation is sufficient for an academic portal, and avoiding a persistent
 * connection keeps the deployment a plain stateless API.
 */

export const notificationDtoSchema = z.object({
  id: objectIdSchema,
  type: notificationTypeSchema,
  priority: notificationPrioritySchema,
  title: z.string(),
  body: z.string(),
  /** In-app route the notification should open, validated to be app-relative. */
  link: z.string().nullable(),
  read: z.boolean(),
  readAt: instantSchema.nullable(),
  /** The academic record this notification refers to, for deep linking. */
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
  /** Omit to mark every unread notification as read. */
  notificationIds: z.array(objectIdSchema).min(1).max(500).optional(),
});
export type MarkNotificationsReadRequest = z.infer<typeof markNotificationsReadRequestSchema>;

export const markNotificationsReadResponseSchema = z.object({
  updated: z.number().int().min(0),
  unread: z.number().int().min(0),
});

/**
 * Internal, non-HTTP payload used by services (and the worker) to request
 * delivery. Kept in the shared package so the worker and the API cannot drift on
 * field names when the job payload is serialised into MongoDB.
 */
export const notificationIntentSchema = z.object({
  userIds: z.array(objectIdSchema).min(1).max(5000),
  type: notificationTypeSchema,
  priority: notificationPrioritySchema.default("normal"),
  title: z.string().trim().min(1).max(180),
  body: z.string().trim().min(1).max(2000),
  link: z.string().max(512).nullable().default(null),
  refType: z.string().max(64).nullable().default(null),
  refId: objectIdSchema.nullable().default(null),
  /** Collapses duplicates: the same key is not delivered twice in a window. */
  dedupeKey: z.string().max(200).nullable().default(null),
});
export type NotificationIntent = z.infer<typeof notificationIntentSchema>;

/**
 * Administrative broadcast.
 *
 * A broadcast is a targeted notification sent by an administrator to a group rather than to
 * named individuals. The group is described by the same dimensions the academic structure
 * uses — department, programme, intake year, section, term — because that is how a registrar
 * thinks about who needs to hear something.
 *
 * Recipients are resolved **server-side** from the profile records. The client never
 * supplies a recipient list, which is what stops a broadcast from being used to enumerate
 * or reach arbitrary accounts.
 */
export const BROADCAST_AUDIENCES = ["students", "faculty", "everyone"] as const;
export const broadcastAudienceSchema = z.enum(BROADCAST_AUDIENCES);
export type BroadcastAudience = z.infer<typeof broadcastAudienceSchema>;

export const broadcastTargetSchema = z
  .object({
    /**
     * Which population to reach. `everyone` means students and faculty in the chosen scope —
     * administrators are excluded, because a broadcast is an academic notice and sending it
     * to the registrar's own office would be noise.
     */
    audience: broadcastAudienceSchema.default("students"),
    /** Restrict to one department. Applies to students through their programme. */
    departmentId: objectIdSchema.nullable().default(null),
    /** Restrict to one programme. */
    programmeId: objectIdSchema.nullable().default(null),
    /**
     * Restrict to one intake year's cohort. This is the "specific year students" selector: a
     * batch is one admission year of one programme, so choosing a batch together with a
     * department expresses "the 2023 intake in Computer Science".
     */
    batchId: objectIdSchema.nullable().default(null),
    /** Restrict to one section. */
    sectionId: objectIdSchema.nullable().default(null),
    /** Restrict to one academic term's active enrolments. */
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
  /** App-relative destination opened when the notification is clicked. */
  link: z.string().trim().max(512).nullable().default(null),
});
export type BroadcastNotificationRequest = z.infer<typeof broadcastNotificationRequestSchema>;

export const broadcastNotificationResponseSchema = z.object({
  /** How many accounts the target resolved to. */
  recipients: z.number().int().min(0),
  /** How many notification records were actually created (dedupe may lower this). */
  delivered: z.number().int().min(0),
  /** True when the fan-out was handed to a background job. */
  queued: z.boolean(),
});
export type BroadcastNotificationResponse = z.infer<typeof broadcastNotificationResponseSchema>;

/** The population a broadcast target resolves to, for a preview before sending. */
export const broadcastPreviewSchema = z.object({
  students: z.number().int().min(0),
  faculty: z.number().int().min(0),
  total: z.number().int().min(0),
});
export type BroadcastPreview = z.infer<typeof broadcastPreviewSchema>;
