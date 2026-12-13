import { z } from "zod";

import { assessmentStateSchema, assessmentTypeSchema, resultStatusSchema } from "./common/enums.js";
import { booleanQueryParamSchema, calendarDateSchema, instantSchema, listQuerySchema, objectIdSchema, reasonSchema } from "./common/primitives.js";
import { namedRefOptionalSchema, userRefSchema } from "./common/dto.js";
import { assessmentSchemeSchema } from "./settings.js";



export const assessmentResultsSummarySchema = z.object({
  total: z.number().int().min(0),
  graded: z.number().int().min(0),
  absent: z.number().int().min(0),
  notSubmitted: z.number().int().min(0),
  notGraded: z.number().int().min(0),
  average: z.number().nullable(),
  highest: z.number().nullable(),
  lowest: z.number().nullable(),
  completionPercentage: z.number().min(0).max(100).nullable(),
});
export type AssessmentResultsSummary = z.infer<typeof assessmentResultsSummarySchema>;

export const assessmentDefinitionDtoSchema = z.object({
  id: objectIdSchema,
  offering: z.object({
    id: objectIdSchema,
    courseCode: z.string(),
    courseTitle: z.string(),
    sectionName: z.string(),
    termName: z.string(),
  }),
  componentKey: z.string().nullable(),
  type: assessmentTypeSchema,
  title: z.string(),
  sequence: z.number().int().min(1).max(50),
  maxMarks: z.number().positive(),
  weightagePercent: z.number().min(0).max(100).nullable(),
  assessmentDate: calendarDateSchema.nullable(),
  state: assessmentStateSchema,
  instructions: z.string().nullable(),
  publishedAt: instantSchema.nullable(),
  publishedBy: userRefSchema.nullable(),
  createdBy: userRefSchema.nullable(),
  resultsSummary: assessmentResultsSummarySchema.nullable(),
  countsTowardsInternalTotal: z.boolean(),
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type AssessmentDefinitionDto = z.infer<typeof assessmentDefinitionDtoSchema>;

export const createAssessmentRequestSchema = z.object({
  courseOfferingId: objectIdSchema,
  componentKey: z.string().trim().max(40).optional(),
  type: assessmentTypeSchema,
  title: z.string().trim().min(2).max(140),
  sequence: z.coerce.number().int().min(1).max(50).default(1),
  maxMarks: z.coerce.number().positive().max(1000),
  weightagePercent: z.coerce.number().min(0).max(100).nullable().optional(),
  assessmentDate: calendarDateSchema.optional(),
  instructions: z.string().trim().max(2000).optional(),
});
export type CreateAssessmentRequest = z.infer<typeof createAssessmentRequestSchema>;

export const updateAssessmentRequestSchema = z
  .object({
    title: z.string().trim().min(2).max(140).optional(),
    maxMarks: z.coerce.number().positive().max(1000).optional(),
    weightagePercent: z.coerce.number().min(0).max(100).nullable().optional(),
    assessmentDate: calendarDateSchema.nullable().optional(),
    instructions: z.string().trim().max(2000).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No changes supplied" });
export type UpdateAssessmentRequest = z.infer<typeof updateAssessmentRequestSchema>;


export const assessmentResultDtoSchema = z
  .object({
    id: objectIdSchema,
    assessmentId: objectIdSchema,
    student: z.object({
      id: objectIdSchema,
      enrollmentNumber: z.string(),
      fullName: z.string(),
    }),
    status: resultStatusSchema,
    marks: z.number().min(0).nullable(),
    outOf: z.number().positive(),
    percentage: z.number().min(0).max(100).nullable(),
    countsTowardsTotal: z.boolean(),
    gradedAt: instantSchema.nullable(),
    gradedBy: userRefSchema.nullable(),
    publishedAt: instantSchema.nullable(),
    revisionCount: z.number().int().min(0),
    lastCorrectionReason: z.string().nullable(),
    version: z.number().int().min(0),
  })
  .superRefine((value, ctx) => {
    if (value.status === "graded" && value.marks === null) {
      ctx.addIssue({ code: "custom", path: ["marks"], message: "A graded result needs a mark" });
    }
    if (value.status !== "graded" && value.marks !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["marks"],
        message: "Only graded results carry a mark",
      });
    }
    if (value.marks !== null && value.marks > value.outOf) {
      ctx.addIssue({ code: "custom", path: ["marks"], message: "Mark exceeds the maximum" });
    }
  });
export type AssessmentResultDto = z.infer<typeof assessmentResultDtoSchema>;

export const marksGridRowSchema = z.object({
  studentUserId: objectIdSchema,
  enrolmentId: objectIdSchema,
  enrollmentNumber: z.string(),
  fullName: z.string(),
  rollNumber: z.string().nullable(),
  resultId: objectIdSchema.nullable(),
  status: resultStatusSchema.nullable(),
  marks: z.number().min(0).nullable(),
  version: z.number().int().min(0).nullable(),
  isPublished: z.boolean(),
  revisionCount: z.number().int().min(0),
});
export type MarksGridRow = z.infer<typeof marksGridRowSchema>;

export const marksGridSchema = z.object({
  assessment: assessmentDefinitionDtoSchema,
  rows: z.array(marksGridRowSchema),
  summary: assessmentResultsSummarySchema,
  scheme: assessmentSchemeSchema.nullable(),
  generatedAt: instantSchema,
});
export type MarksGrid = z.infer<typeof marksGridSchema>;

export const markEntrySchema = z
  .object({
    studentUserId: objectIdSchema,
    status: resultStatusSchema,
    marks: z.number().min(0).max(1000).nullable().default(null),
    expectedVersion: z.number().int().min(0).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.status === "graded" && value.marks === null) {
      ctx.addIssue({ code: "custom", path: ["marks"], message: "Enter a mark or mark as absent" });
    }
    if (value.status !== "graded" && value.marks !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["marks"],
        message: "Remove the mark or set the status to graded",
      });
    }
  });
export type MarkEntry = z.infer<typeof markEntrySchema>;

export const saveAssessmentResultsRequestSchema = z.object({
  mode: z.enum(["draft", "submit"]),
  records: z.array(markEntrySchema).min(1, "Enter at least one mark").max(2000),
  expectedDefinitionVersion: z.string().max(64).optional(),
});
export type SaveAssessmentResultsRequest = z.infer<typeof saveAssessmentResultsRequestSchema>;

export const saveAssessmentResultsResponseSchema = z.object({
  saved: z.number().int().min(0),
  unchanged: z.number().int().min(0),
  rejected: z.array(
    z.object({
      studentUserId: objectIdSchema,
      message: z.string(),
      code: z.string(),
    }),
  ),
  summary: assessmentResultsSummarySchema,
  invalidatedCaches: z.number().int().min(0),
});
export type SaveAssessmentResultsResponse = z.infer<typeof saveAssessmentResultsResponseSchema>;

export const publishAssessmentRequestSchema = z.object({
  acknowledgeIncomplete: z.boolean().default(false),
  note: z.string().trim().max(500).optional(),
});
export type PublishAssessmentRequest = z.infer<typeof publishAssessmentRequestSchema>;

export const publishAssessmentResponseSchema = z.object({
  assessment: assessmentDefinitionDtoSchema,
  publishedResults: z.number().int().min(0),
  notifiedStudents: z.number().int().min(0),
  incompleteRows: z.number().int().min(0),
});
export type PublishAssessmentResponse = z.infer<typeof publishAssessmentResponseSchema>;

export const unpublishAssessmentRequestSchema = z.object({
  reason: reasonSchema,
});
export type UnpublishAssessmentRequest = z.infer<typeof unpublishAssessmentRequestSchema>;

export const correctAssessmentResultRequestSchema = z.object({
  status: resultStatusSchema,
  marks: z.number().min(0).max(1000).nullable().default(null),
  reason: reasonSchema,
  expectedVersion: z.number().int().min(0).optional(),
});
export type CorrectAssessmentResultRequest = z.infer<typeof correctAssessmentResultRequestSchema>;

export const assessmentRevisionDtoSchema = z.object({
  id: objectIdSchema,
  resultId: objectIdSchema,
  student: z.object({ id: objectIdSchema, fullName: z.string() }),
  previousStatus: resultStatusSchema.nullable(),
  previousMarks: z.number().nullable(),
  newStatus: resultStatusSchema,
  newMarks: z.number().nullable(),
  reason: z.string().nullable(),
  changedBy: userRefSchema.nullable(),
  changedAt: instantSchema,
  wasPublished: z.boolean(),
});
export type AssessmentRevisionDto = z.infer<typeof assessmentRevisionDtoSchema>;


export const studentAssessmentResultSchema = z.object({
  assessmentId: objectIdSchema,
  componentKey: z.string().nullable(),
  type: assessmentTypeSchema,
  title: z.string(),
  sequence: z.number().int().min(1),
  maxMarks: z.number().positive(),
  weightagePercent: z.number().nullable(),
  assessmentDate: calendarDateSchema.nullable(),
  status: resultStatusSchema,
  marks: z.number().min(0).nullable(),
  percentage: z.number().min(0).max(100).nullable(),
  publishedAt: instantSchema,
});

export type StudentAssessmentResult = z.infer<typeof studentAssessmentResultSchema>;

export const studentComponentViewSchema = z.object({
  componentKey: z.string(),
  label: z.string(),
  type: assessmentTypeSchema,
  weightagePercent: z.number(),
  assessments: z.array(studentAssessmentResultSchema),
  requiredCount: z.number().int().min(1),
  countedCount: z.number().int().min(0),
  achieved: z.number().min(0).nullable(),
  maximum: z.number().min(0),
  achievedPercent: z.number().min(0).max(100).nullable(),
  isComplete: z.boolean(),
  notes: z.array(z.string()),
});
export type StudentComponentView = z.infer<typeof studentComponentViewSchema>;

export const internalTotalSchema = z.object({
  achieved: z.number().min(0).nullable(),
  maximum: z.number().min(0),
  percentage: z.number().min(0).max(100).nullable(),
  isComplete: z.boolean(),
  componentsPublished: z.number().int().min(0),
  componentsTotal: z.number().int().min(0),
  rounding: z.enum(["none", "half_up", "floor"]),
  notes: z.array(z.string()),
});
export type InternalTotal = z.infer<typeof internalTotalSchema>;

export const studentOfferingAssessmentsSchema = z.object({
  offering: z.object({
    id: objectIdSchema,
    courseCode: z.string(),
    courseTitle: z.string(),
    credits: z.number(),
    sectionName: z.string(),
    termName: z.string(),
    instructors: z.array(z.string()),
  }),
  scheme: assessmentSchemeSchema,
  components: z.array(studentComponentViewSchema),
  internalTotal: internalTotalSchema.nullable(),
  generatedAt: instantSchema,
});
export type StudentOfferingAssessments = z.infer<typeof studentOfferingAssessmentsSchema>;

export const studentAssessmentsResponseSchema = z.object({
  student: z.object({
    id: objectIdSchema,
    enrollmentNumber: z.string(),
    fullName: z.string(),
  }),
  term: namedRefOptionalSchema,
  offerings: z.array(studentOfferingAssessmentsSchema),
  recentResults: z.array(
    studentAssessmentResultSchema.extend({
      courseCode: z.string(),
      courseTitle: z.string(),
      offeringId: objectIdSchema,
    }),
  ),
  generatedAt: instantSchema,
  cached: z.boolean(),
});
export type StudentAssessmentsResponse = z.infer<typeof studentAssessmentsResponseSchema>;

export const ASSESSMENT_SORT_FIELDS = [
  "assessmentDate",
  "createdAt",
  "updatedAt",
  "title",
  "sequence",
] as const;

export const listAssessmentsQuerySchema = listQuerySchema.extend({
  sortBy: z.enum(ASSESSMENT_SORT_FIELDS).default("assessmentDate"),
  courseOfferingId: objectIdSchema.optional(),
  termId: objectIdSchema.optional(),
  type: assessmentTypeSchema.optional(),
  state: assessmentStateSchema.optional(),
  mine: booleanQueryParamSchema.default(false),
  incompleteOnly: booleanQueryParamSchema.default(false),
});
export type ListAssessmentsQuery = z.infer<typeof listAssessmentsQuerySchema>;

export const listAssessmentRevisionsQuerySchema = listQuerySchema;

export const studentAssessmentsQuerySchema = z.object({
  termId: objectIdSchema.optional(),
  courseOfferingId: objectIdSchema.optional(),
});
export type StudentAssessmentsQuery = z.infer<typeof studentAssessmentsQuerySchema>;
