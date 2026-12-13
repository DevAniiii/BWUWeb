import { z } from "zod";

import {
  attendanceStatusSchema,
  sessionStatusSchema,
  sessionSubmissionStateSchema,
} from "./common/enums.js";
import { booleanQueryParamSchema, calendarDateSchema, clockTimeSchema, instantSchema, listQuerySchema, objectIdSchema, reasonSchema } from "./common/primitives.js";
import { namedRefOptionalSchema, userRefSchema } from "./common/dto.js";
import { attendancePolicySchema } from "./settings.js";


export const sessionSlotSchema = z
  .string()
  .trim()
  .min(1, "Enter a period or slot label")
  .max(20, "Slot labels are at most 20 characters");


export const attendanceCountsSchema = z.object({
  total: z.number().int().min(0),
  present: z.number().int().min(0),
  absent: z.number().int().min(0),
  late: z.number().int().min(0),
  excused: z.number().int().min(0),
  unmarked: z.number().int().min(0),
});
export type AttendanceCounts = z.infer<typeof attendanceCountsSchema>;

export const attendanceSessionDtoSchema = z.object({
  id: objectIdSchema,
  offering: z.object({
    id: objectIdSchema,
    courseCode: z.string(),
    courseTitle: z.string(),
    sectionName: z.string(),
    termName: z.string(),
  }),
  date: calendarDateSchema,
  slot: z.string(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  status: sessionStatusSchema,
  submissionState: sessionSubmissionStateSchema,
  topic: z.string().nullable(),
  counts: attendanceCountsSchema,
  markedBy: userRefSchema.nullable(),
  submittedAt: instantSchema.nullable(),
  cancelledAt: instantSchema.nullable(),
  cancelledBy: userRefSchema.nullable(),
  cancellationReason: z.string().nullable(),
  isLocked: z.boolean(),
  canEdit: z.boolean(),
  version: z.number().int().min(0),
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type AttendanceSessionDto = z.infer<typeof attendanceSessionDtoSchema>;

export const attendanceRecordDtoSchema = z.object({
  id: objectIdSchema,
  sessionId: objectIdSchema,
  student: z.object({
    id: objectIdSchema,
    enrollmentNumber: z.string(),
    fullName: z.string(),
  }),
  status: attendanceStatusSchema,
  countsAsAttended: z.boolean(),
  markedAt: instantSchema,
  markedBy: userRefSchema.nullable(),
  correctedAt: instantSchema.nullable(),
  correctedBy: userRefSchema.nullable(),
  correctionReason: z.string().nullable(),
  version: z.number().int().min(0),
});
export type AttendanceRecordDto = z.infer<typeof attendanceRecordDtoSchema>;

export const sessionRosterEntrySchema = z.object({
  enrolmentId: objectIdSchema,
  studentUserId: objectIdSchema,
  enrollmentNumber: z.string(),
  fullName: z.string(),
  photoUrl: z.string().nullable(),
  rollNumber: z.string().nullable(),
  status: attendanceStatusSchema.nullable(),
  recordId: objectIdSchema.nullable(),
  version: z.number().int().min(0).nullable(),
});
export type SessionRosterEntry = z.infer<typeof sessionRosterEntrySchema>;

export const attendanceSessionDetailSchema = z.object({
  session: attendanceSessionDtoSchema,
  roster: z.array(sessionRosterEntrySchema),
  policy: attendancePolicySchema,
});
export type AttendanceSessionDetail = z.infer<typeof attendanceSessionDetailSchema>;

export const createAttendanceSessionRequestSchema = z.object({
  courseOfferingId: objectIdSchema,
  date: calendarDateSchema,
  slot: sessionSlotSchema,
  startTime: clockTimeSchema.optional(),
  endTime: clockTimeSchema.optional(),
  topic: z.string().trim().max(200).optional(),
});
export type CreateAttendanceSessionRequest = z.infer<typeof createAttendanceSessionRequestSchema>;

export const saveAttendanceRequestSchema = z.object({
  mode: z.enum(["draft", "submit"]),
  records: z
    .array(
      z.object({
        studentUserId: objectIdSchema,
        status: attendanceStatusSchema,
      }),
    )
    .min(1, "Mark at least one student")
    .max(2000),
  expectedVersion: z.number().int().min(0).optional(),
  session: createAttendanceSessionRequestSchema.optional(),
});
export type SaveAttendanceRequest = z.infer<typeof saveAttendanceRequestSchema>;

export const correctAttendanceRecordRequestSchema = z.object({
  status: attendanceStatusSchema,
  reason: reasonSchema,
  expectedVersion: z.number().int().min(0).optional(),
});
export type CorrectAttendanceRecordRequest = z.infer<typeof correctAttendanceRecordRequestSchema>;

export const cancelAttendanceSessionRequestSchema = z.object({
  reason: reasonSchema,
});
export type CancelAttendanceSessionRequest = z.infer<typeof cancelAttendanceSessionRequestSchema>;

export const attendanceSessionHistoryEntrySchema = z.object({
  id: objectIdSchema,
  action: z.enum([
    "session_created",
    "roster_saved",
    "roster_submitted",
    "record_corrected",
    "session_cancelled",
    "session_reopened",
  ]),
  actor: userRefSchema.nullable(),
  at: instantSchema,
  reason: z.string().nullable(),
  changes: z
    .array(
      z.object({
        studentUserId: objectIdSchema.nullable(),
        studentName: z.string().nullable(),
        from: z.string().nullable(),
        to: z.string().nullable(),
      }),
    )
    .max(50),
  requestId: z.string().nullable(),
});
export type AttendanceSessionHistoryEntry = z.infer<typeof attendanceSessionHistoryEntrySchema>;

export const listAttendanceSessionsQuerySchema = listQuerySchema.extend({
  sortBy: z.enum(["date", "createdAt", "updatedAt"]).default("date"),
  courseOfferingId: objectIdSchema.optional(),
  termId: objectIdSchema.optional(),
  sectionId: objectIdSchema.optional(),
  facultyUserId: objectIdSchema.optional(),
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
  status: sessionStatusSchema.optional(),
  submissionState: sessionSubmissionStateSchema.optional(),
  mine: booleanQueryParamSchema.default(false),
});
export type ListAttendanceSessionsQuery = z.infer<typeof listAttendanceSessionsQuerySchema>;


export const attendanceStandingSchema = z.enum(["sufficient", "warning", "short", "no_data"]);
export type AttendanceStanding = z.infer<typeof attendanceStandingSchema>;

export const attendanceRecoverySchema = z.object({
  classesNeededToRecover: z.number().int().min(0).nullable(),
  isRecoverable: z.boolean(),
  classesCanStillMiss: z.number().int().min(0).nullable(),
  marginPercentagePoints: z.number(),
});
export type AttendanceRecovery = z.infer<typeof attendanceRecoverySchema>;

export const subjectAttendanceSummarySchema = z.object({
  offering: z.object({
    id: objectIdSchema,
    courseCode: z.string(),
    courseTitle: z.string(),
    credits: z.number(),
    sectionName: z.string(),
    termName: z.string(),
    instructors: z.array(z.string()),
  }),
  counts: z.object({
    conducted: z.number().int().min(0),
    present: z.number().int().min(0),
    absent: z.number().int().min(0),
    late: z.number().int().min(0),
    excused: z.number().int().min(0),
    cancelled: z.number().int().min(0),
    missed: z.number().int().min(0),
    attended: z.number().int().min(0),
  }),
  percentage: z.number().min(0).max(100).nullable(),
  requiredPercentage: z.number().min(0).max(100),
  standing: attendanceStandingSchema,
  recovery: attendanceRecoverySchema,
});
export type SubjectAttendanceSummary = z.infer<typeof subjectAttendanceSummarySchema>;

export const attendanceSummarySchema = z.object({
  student: z.object({
    id: objectIdSchema,
    enrollmentNumber: z.string(),
    fullName: z.string(),
  }),
  term: namedRefOptionalSchema,
  overall: subjectAttendanceSummarySchema.shape.counts
    .extend({
      percentage: z.number().min(0).max(100).nullable(),
      requiredPercentage: z.number().min(0).max(100),
      standing: attendanceStandingSchema,
      recovery: attendanceRecoverySchema,
    })
    .nullable(),
  subjects: z.array(subjectAttendanceSummarySchema),
  shortfallSubjects: z.array(subjectAttendanceSummarySchema),
  policy: attendancePolicySchema,
  generatedAt: instantSchema,
  cached: z.boolean(),
});
export type AttendanceSummary = z.infer<typeof attendanceSummarySchema>;

export const attendanceHistoryEntrySchema = z.object({
  id: objectIdSchema,
  sessionId: objectIdSchema,
  date: calendarDateSchema,
  slot: z.string(),
  startTime: z.string().nullable(),
  sessionStatus: sessionStatusSchema,
  topic: z.string().nullable(),
  offering: z.object({
    id: objectIdSchema,
    courseCode: z.string(),
    courseTitle: z.string(),
  }),
  status: attendanceStatusSchema.nullable(),
  corrected: z.boolean(),
  correctionReason: z.string().nullable(),
  markedAt: instantSchema.nullable(),
});
export type AttendanceHistoryEntry = z.infer<typeof attendanceHistoryEntrySchema>;

export const attendanceHistoryQuerySchema = listQuerySchema.extend({
  sortBy: z.enum(["date", "createdAt"]).default("date"),
  courseOfferingId: objectIdSchema.optional(),
  termId: objectIdSchema.optional(),
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
  status: attendanceStatusSchema.optional(),
  includeCancelled: booleanQueryParamSchema.default(true),
});
export type AttendanceHistoryQuery = z.infer<typeof attendanceHistoryQuerySchema>;

export const subjectAttendanceDetailSchema = z.object({
  summary: subjectAttendanceSummarySchema,
  policy: attendancePolicySchema,
  recentSessions: z.array(attendanceHistoryEntrySchema),
});
export type SubjectAttendanceDetail = z.infer<typeof subjectAttendanceDetailSchema>;
