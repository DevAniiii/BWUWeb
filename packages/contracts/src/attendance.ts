import { z } from "zod";

import {
  attendanceStatusSchema,
  sessionStatusSchema,
  sessionSubmissionStateSchema,
} from "./common/enums.js";
import { booleanQueryParamSchema, calendarDateSchema, clockTimeSchema, instantSchema, listQuerySchema, objectIdSchema, reasonSchema } from "./common/primitives.js";
import { namedRefOptionalSchema, userRefSchema } from "./common/dto.js";
import { attendancePolicySchema } from "./settings.js";

/**
 * Attendance contracts.
 *
 * Two invariants shape this module:
 *
 *  1. **Cancelled classes are session-level, not student-level.** A cancelled
 *     class was not held, so it must not appear as an absence for anyone and must
 *     not enter any denominator. Modelling cancellation as a fifth attendance
 *     status would have made it possible for one student in a class to be
 *     "cancelled" and another "absent", which is meaningless.
 *
 *  2. **Draft rosters are invisible to students.** Faculty frequently save a
 *     roster while still checking it. A percentage shown to a student is derived
 *     only from submitted sessions; the draft state never leaks into a published
 *     figure. `draftSessionsAffectStudents` is typed as the literal `false` in the
 *     policy so this cannot be configured away.
 */

export const sessionSlotSchema = z
  .string()
  .trim()
  .min(1, "Enter a period or slot label")
  .max(20, "Slot labels are at most 20 characters");

// ————————————————————————————— Sessions —————————————————————————————

export const attendanceCountsSchema = z.object({
  total: z.number().int().min(0),
  present: z.number().int().min(0),
  absent: z.number().int().min(0),
  late: z.number().int().min(0),
  excused: z.number().int().min(0),
  /** Students on the roster with no record against this session. */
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
  /** `held` contributes to attendance; `cancelled` never does. */
  status: sessionStatusSchema,
  /** `draft` rosters are visible to faculty only. */
  submissionState: sessionSubmissionStateSchema,
  topic: z.string().nullable(),
  counts: attendanceCountsSchema,
  markedBy: userRefSchema.nullable(),
  submittedAt: instantSchema.nullable(),
  cancelledAt: instantSchema.nullable(),
  cancelledBy: userRefSchema.nullable(),
  cancellationReason: z.string().nullable(),
  /**
   * True once the correction window has lapsed (or the session was locked by an
   * administrator). Locked sessions require an approved correction request.
   */
  isLocked: z.boolean(),
  /** True when the caller may still edit it directly. */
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
  /** Whether the mark was credited as attendance under the active policy. */
  countsAsAttended: z.boolean(),
  markedAt: instantSchema,
  markedBy: userRefSchema.nullable(),
  correctedAt: instantSchema.nullable(),
  correctedBy: userRefSchema.nullable(),
  correctionReason: z.string().nullable(),
  version: z.number().int().min(0),
});
export type AttendanceRecordDto = z.infer<typeof attendanceRecordDtoSchema>;

/**
 * One row of the attendance marking screen: the enrolled student plus whatever is
 * already recorded, so the grid renders in a single request.
 */
export const sessionRosterEntrySchema = z.object({
  enrolmentId: objectIdSchema,
  studentUserId: objectIdSchema,
  enrollmentNumber: z.string(),
  fullName: z.string(),
  photoUrl: z.string().nullable(),
  rollNumber: z.string().nullable(),
  /** Null when this student has no record yet for the session. */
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

/**
 * Saving a roster. `mode: "draft"` persists marks without making them visible to
 * students; `mode: "submit"` locks the roster in and makes it authoritative.
 *
 * `expectedVersion` enables optimistic concurrency control: two instructors
 * editing the same session from two devices is a real scenario, and the second
 * save must fail loudly rather than silently overwrite the first.
 */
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
  /** When present, the save is rejected if the session has moved on. */
  expectedVersion: z.number().int().min(0).optional(),
  /** Optional because a session can be created lazily by the first save. */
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
  /** Only the fields that changed, so the UI can show a focused diff. */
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

// ————————————————————————————— Summaries —————————————————————————————

/**
 * Attendance standing for one course offering.
 *
 * `percentage` is null — never 0 — when no class has been conducted, so the UI can
 * say "no classes yet" instead of rendering a red 0%. `classesNeededToRecover` is
 * the institution-specific answer students actually want: how many consecutive
 * classes must be attended to reach the requirement. Computed by the domain
 * service so the API, the worker and any future client agree exactly.
 */
export const attendanceStandingSchema = z.enum(["sufficient", "warning", "short", "no_data"]);
export type AttendanceStanding = z.infer<typeof attendanceStandingSchema>;

export const attendanceRecoverySchema = z.object({
  /** Consecutive attended classes required to reach the requirement; 0 if already met. */
  classesNeededToRecover: z.number().int().min(0).nullable(),
  /** False when the requirement is mathematically unreachable this term. */
  isRecoverable: z.boolean(),
  /**
   * Consecutive absences the student can absorb and still remain at or above the
   * requirement. Null when the requirement is 0%, which is unbounded rather than
   * a large number.
   */
  classesCanStillMiss: z.number().int().min(0).nullable(),
  /** Percentage points above (positive) or below (negative) the requirement. */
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
    /** Conducted classes that were not attended under the active policy. */
    missed: z.number().int().min(0),
    /** Classes credited as attended under the active policy. */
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
  /**
   * Overall attendance is attended ÷ conducted across *all* subjects — not the
   * mean of subject percentages. Averaging percentages would let a subject with a
   * single class distort the overall figure, which institutions do not accept.
   */
  overall: subjectAttendanceSummarySchema.shape.counts
    .extend({
      percentage: z.number().min(0).max(100).nullable(),
      requiredPercentage: z.number().min(0).max(100),
      standing: attendanceStandingSchema,
      recovery: attendanceRecoverySchema,
    })
    .nullable(),
  subjects: z.array(subjectAttendanceSummarySchema),
  /** Subjects below the requirement, surfaced first on the student dashboard. */
  shortfallSubjects: z.array(subjectAttendanceSummarySchema),
  policy: attendancePolicySchema,
  generatedAt: instantSchema,
  /** True when served from cache; lets the client show "updated N minutes ago". */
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
  /** Null for a cancelled session, where no per-student mark exists. */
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

/** Per-offering history used by the "subject detail" drawer on the student page. */
export const subjectAttendanceDetailSchema = z.object({
  summary: subjectAttendanceSummarySchema,
  policy: attendancePolicySchema,
  recentSessions: z.array(attendanceHistoryEntrySchema),
});
export type SubjectAttendanceDetail = z.infer<typeof subjectAttendanceDetailSchema>;
