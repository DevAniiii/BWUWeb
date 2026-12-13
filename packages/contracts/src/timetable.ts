import { z } from "zod";

import { objectIdSchema } from "./common/primitives.js";
import { NOTIFICATION_PRIORITIES } from "./common/enums.js";

export const DAY_OF_WEEK_LABELS: Record<number, string> = {
  0: "Sunday",
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
};

export const MONITORING_STATUS_VALUES = [
  "upcoming",
  "in_progress",
  "awaiting_submission",
  "draft",
  "pending",
  "submitted",
  "cancelled",
  "rescheduled",
] as const;
export const monitoringStatusValueSchema = z.enum(MONITORING_STATUS_VALUES);
export type MonitoringStatusValue = z.infer<typeof monitoringStatusValueSchema>;

export const monitoringClassRowSchema = z.object({
  occurrenceId: objectIdSchema,
  courseOfferingId: objectIdSchema,
  courseCode: z.string(),
  courseTitle: z.string(),
  sectionName: z.string(),
  date: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  period: z.string(),
  room: z.string().nullable(),
  status: monitoringStatusValueSchema,
  state: z.enum(["scheduled", "cancelled", "rescheduled"]),
  attendanceSessionId: objectIdSchema.nullable(),
  actionHref: z.string().nullable(),
  actionLabel: z.string().nullable(),
});
export type MonitoringClassRow = z.infer<typeof monitoringClassRowSchema>;

export const facultyMonitoringSchema = z.object({
  classes: z.array(monitoringClassRowSchema),
  counts: z.object({
    total: z.number().int().min(0),
    submitted: z.number().int().min(0),
    pending: z.number().int().min(0),
    drafts: z.number().int().min(0),
    upcoming: z.number().int().min(0),
    cancelled: z.number().int().min(0),
    awaitingSubmission: z.number().int().min(0),
  }),
  summary: z.string(),
});
export type FacultyMonitoring = z.infer<typeof facultyMonitoringSchema>;

export const createTimetableEntryRequestSchema = z
  .object({
    courseOfferingId: objectIdSchema,
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    period: z.string().trim().min(1).max(12),
    effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    effectiveTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    room: z.string().trim().max(60).nullable().optional(),
    facultyUserId: objectIdSchema.nullable().optional(),
  })
  .refine((value) => value.startTime < value.endTime, {
    message: "The end time must be later than the start time",
    path: ["endTime"],
  })
  .refine((value) => value.effectiveFrom <= value.effectiveTo, {
    message: "The end date must not precede the start date",
    path: ["effectiveTo"],
  });
export type CreateTimetableEntryRequest = z.infer<typeof createTimetableEntryRequestSchema>;

export const timetableEntryViewSchema = z.object({
  id: objectIdSchema,
  courseOfferingId: objectIdSchema,
  courseCode: z.string(),
  courseTitle: z.string(),
  sectionId: objectIdSchema,
  sectionName: z.string(),
  facultyUserId: objectIdSchema,
  facultyName: z.string(),
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: z.string(),
  endTime: z.string(),
  period: z.string(),
  room: z.string().nullable(),
  effectiveFrom: z.string(),
  effectiveTo: z.string(),
  status: z.enum(["active", "archived"]),
  occurrenceCount: z.number().int().min(0),
});
export type TimetableEntryView = z.infer<typeof timetableEntryViewSchema>;

export const cancelClassRequestSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type CancelClassRequest = z.infer<typeof cancelClassRequestSchema>;

export const rescheduleClassRequestSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  period: z.string().trim().min(1).max(12),
  reason: z.string().trim().min(3).max(500),
});
export type RescheduleClassRequest = z.infer<typeof rescheduleClassRequestSchema>;

export const academicCalendarEntrySchema = z.object({
  id: objectIdSchema,
  date: z.string(),
  name: z.string(),
  kind: z.enum(["holiday", "non_working", "exam", "event"]),
  scope: z.enum(["institution", "department", "programme"]),
  scopeRefId: objectIdSchema.nullable(),
  suspendsClasses: z.boolean(),
  note: z.string().nullable(),
});
export type AcademicCalendarEntry = z.infer<typeof academicCalendarEntrySchema>;

export const upsertCalendarEntryRequestSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  name: z.string().trim().min(2).max(160),
  kind: z.enum(["holiday", "non_working", "exam", "event"]),
  scope: z.enum(["institution", "department", "programme"]),
  scopeRefId: objectIdSchema.nullable().optional(),
  suspendsClasses: z.boolean(),
  note: z.string().trim().max(500).nullable().optional(),
});
export type UpsertCalendarEntryRequest = z.infer<typeof upsertCalendarEntryRequestSchema>;

export const monitoringRunResultSchema = z.object({
  scanned: z.number().int().min(0),
  remindersSent: z.number().int().min(0),
  digestsSent: z.number().int().min(0),
  resolved: z.number().int().min(0),
  occurrencesGenerated: z.number().int().min(0),
  durationMs: z.number().int().min(0),
});
export type MonitoringRunResult = z.infer<typeof monitoringRunResultSchema>;

export const reminderStageValueSchema = z.enum(["first", "second", "daily"]);
export type ReminderStageValue = z.infer<typeof reminderStageValueSchema>;

export { NOTIFICATION_PRIORITIES };
