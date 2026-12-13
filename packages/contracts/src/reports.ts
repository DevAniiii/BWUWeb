import { z } from "zod";

import { attendanceStatusSchema } from "./common/enums.js";
import { booleanQueryParamSchema, calendarDateSchema, instantSchema, listQuerySchema, objectIdSchema } from "./common/primitives.js";
import { namedRefOptionalSchema } from "./common/dto.js";
import { attendancePolicySchema } from "./settings.js";


export const attendanceDistributionEntrySchema = z.object({
  status: attendanceStatusSchema,
  count: z.number().int().min(0),
  percentage: z.number().min(0).max(100),
});

export const courseAttendanceReportSchema = z.object({
  offering: z.object({
    id: objectIdSchema,
    courseCode: z.string(),
    courseTitle: z.string(),
    sectionName: z.string(),
    termName: z.string(),
    credits: z.number(),
    instructors: z.array(z.string()),
  }),
  policy: attendancePolicySchema,
  totals: z
    .object({
      sessionsHeld: z.number().int().min(0),
      sessionsCancelled: z.number().int().min(0),
      sessionsDraft: z.number().int().min(0),
      conducted: z.number().int().min(0),
      present: z.number().int().min(0),
      absent: z.number().int().min(0),
      late: z.number().int().min(0),
      excused: z.number().int().min(0),
      studentsEnrolled: z.number().int().min(0),
      classPercentage: z.number().min(0).max(100).nullable(),
    })
    .nullable(),
  distribution: z.array(attendanceDistributionEntrySchema),
  students: z.array(
    z.object({
      studentUserId: objectIdSchema,
      enrollmentNumber: z.string(),
      fullName: z.string(),
      conducted: z.number().int().min(0),
      attended: z.number().int().min(0),
      present: z.number().int().min(0),
      absent: z.number().int().min(0),
      late: z.number().int().min(0),
      excused: z.number().int().min(0),
      percentage: z.number().min(0).max(100).nullable(),
      requiredPercentage: z.number().min(0).max(100),
      standing: z.enum(["sufficient", "warning", "short", "no_data"]),
      classesNeededToRecover: z.number().int().min(0).nullable(),
    }),
  ),
  belowThreshold: z.number().int().min(0),
  generatedAt: instantSchema,
});
export type CourseAttendanceReport = z.infer<typeof courseAttendanceReportSchema>;

export const courseAssessmentReportSchema = z.object({
  offering: z.object({
    id: objectIdSchema,
    courseCode: z.string(),
    courseTitle: z.string(),
    sectionName: z.string(),
    termName: z.string(),
  }),
  assessments: z.array(
    z.object({
      id: objectIdSchema,
      type: z.string(),
      title: z.string(),
      sequence: z.number().int(),
      maxMarks: z.number(),
      state: z.string(),
      assessmentDate: calendarDateSchema.nullable(),
      graded: z.number().int().min(0),
      absent: z.number().int().min(0),
      notSubmitted: z.number().int().min(0),
      notGraded: z.number().int().min(0),
      completionPercentage: z.number().min(0).max(100).nullable(),
      average: z.number().nullable(),
      highest: z.number().nullable(),
      lowest: z.number().nullable(),
    }),
  ),
  missingMarks: z.array(
    z.object({
      studentUserId: objectIdSchema,
      enrollmentNumber: z.string(),
      fullName: z.string(),
      outstanding: z.array(
        z.object({ assessmentId: objectIdSchema, title: z.string(), type: z.string() }),
      ),
    }),
  ),
  internalTotals: z.array(
    z.object({
      studentUserId: objectIdSchema,
      enrollmentNumber: z.string(),
      fullName: z.string(),
      achieved: z.number().min(0).nullable(),
      maximum: z.number().min(0),
      percentage: z.number().min(0).max(100).nullable(),
      isComplete: z.boolean(),
    }),
  ),
  generatedAt: instantSchema,
});
export type CourseAssessmentReport = z.infer<typeof courseAssessmentReportSchema>;

export const attendanceShortageReportSchema = z.object({
  scope: z.object({
    term: namedRefOptionalSchema,
    programme: namedRefOptionalSchema,
    section: namedRefOptionalSchema,
  }),
  policy: attendancePolicySchema,
  rows: z.array(
    z.object({
      studentUserId: objectIdSchema,
      enrollmentNumber: z.string(),
      fullName: z.string(),
      programme: z.string().nullable(),
      section: z.string().nullable(),
      conducted: z.number().int().min(0),
      attended: z.number().int().min(0),
      percentage: z.number().min(0).max(100).nullable(),
      standing: z.enum(["sufficient", "warning", "short", "no_data"]),
      classesNeededToRecover: z.number().int().min(0).nullable(),
      subjectsBelowThreshold: z.number().int().min(0),
    }),
  ),
  total: z.number().int().min(0),
  generatedAt: instantSchema,
});
export type AttendanceShortageReport = z.infer<typeof attendanceShortageReportSchema>;

export const EXPORT_DATASETS = [
  "attendance_register",
  "attendance_summary",
  "assessment_marks",
  "internal_totals",
  "student_roster",
  "enrolment_list",
  "audit_log",
] as const;
export const exportDatasetSchema = z.enum(EXPORT_DATASETS);
export type ExportDataset = z.infer<typeof exportDatasetSchema>;

export const exportRequestSchema = z.object({
  dataset: exportDatasetSchema,
  termId: objectIdSchema.optional(),
  courseOfferingId: objectIdSchema.optional(),
  sectionId: objectIdSchema.optional(),
  programmeId: objectIdSchema.optional(),
  assessmentId: objectIdSchema.optional(),
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
});
export type ExportRequest = z.infer<typeof exportRequestSchema>;

export const INLINE_EXPORT_ROW_LIMIT = 5000;

export const listReportsQuerySchema = listQuerySchema.extend({
  termId: objectIdSchema.optional(),
  programmeId: objectIdSchema.optional(),
  sectionId: objectIdSchema.optional(),
  courseOfferingId: objectIdSchema.optional(),
  belowThresholdOnly: booleanQueryParamSchema.default(false),
  minimumPercentage: z.coerce.number().min(0).max(100).optional(),
});
export type ListReportsQuery = z.infer<typeof listReportsQuerySchema>;
