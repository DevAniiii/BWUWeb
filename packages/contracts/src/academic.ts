import { z } from "zod";

import { recordStatusSchema } from "./common/enums.js";
import { objectIdSchema, calendarDateSchema, instantSchema, listQuerySchema } from "./common/primitives.js";
import { namedRefOptionalSchema, timestampsSchema } from "./common/dto.js";

/**
 * Academic structure contracts.
 *
 * The hierarchy is modelled explicitly rather than collapsed into a single
 * "class" concept, because each level answers a different question:
 *
 *   Department      → who owns the subject academically
 *   Programme       → what degree the student is enrolled in (e.g. B.Tech CSE)
 *   Academic year   → the institutional session (2025–2026)
 *   Academic term   → the teaching period inside it (Odd / Even semester)
 *   Batch           → the cohort admitted together (2023 intake)
 *   Section         → the teaching group inside a batch (CSE-3A)
 *
 * Attendance and internal marks always hang off a course *offering* — a course
 * definition taught to one section in one term — which is the only level at which
 * "who teaches it" and "who is enrolled" have an unambiguous answer. Structural
 * records are archived, never deleted, so a transcript-length history survives
 * progression between terms.
 */

// ————————————————————————————— Department —————————————————————————————

export const departmentDtoSchema = z.object({
  id: objectIdSchema,
  code: z.string(),
  name: z.string(),
  shortName: z.string().nullable(),
  head: namedRefOptionalSchema,
  status: recordStatusSchema,
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type DepartmentDto = z.infer<typeof departmentDtoSchema>;

export const createDepartmentRequestSchema = z.object({
  code: z.string().trim().min(2).max(16).toUpperCase(),
  name: z.string().trim().min(3).max(160),
  shortName: z.string().trim().max(40).optional(),
  headFacultyId: objectIdSchema.nullable().optional(),
});
export const updateDepartmentRequestSchema = createDepartmentRequestSchema.partial();

// ————————————————————————————— Programme —————————————————————————————

export const programmeDtoSchema = z.object({
  id: objectIdSchema,
  code: z.string(),
  name: z.string(),
  shortName: z.string().nullable(),
  department: namedRefOptionalSchema,
  durationYears: z.number().int().min(1).max(8),
  totalTerms: z.number().int().min(1).max(16).nullable(),
  status: recordStatusSchema,
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type ProgrammeDto = z.infer<typeof programmeDtoSchema>;

export const createProgrammeRequestSchema = z.object({
  code: z.string().trim().min(2).max(24).toUpperCase(),
  name: z.string().trim().min(3).max(160),
  shortName: z.string().trim().max(40).optional(),
  departmentId: objectIdSchema,
  durationYears: z.coerce.number().int().min(1).max(8),
  totalTerms: z.coerce.number().int().min(1).max(16).nullable().optional(),
});
export const updateProgrammeRequestSchema = createProgrammeRequestSchema.partial();

// ————————————————————————————— Academic year —————————————————————————————

export const academicYearDtoSchema = z.object({
  id: objectIdSchema,
  name: z.string(),
  code: z.string(),
  startDate: calendarDateSchema,
  endDate: calendarDateSchema,
  isCurrent: z.boolean(),
  status: recordStatusSchema,
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type AcademicYearDto = z.infer<typeof academicYearDtoSchema>;

/**
 * Base shape shared by the create and update schemas. The date-order refinement
 * lives only on the create variant: a partial update carries neither date, so the
 * rule cannot be evaluated there — the service re-checks the merged record.
 */
const academicYearBaseSchema = z.object({
  code: z.string().trim().min(4).max(16),
  name: z.string().trim().min(4).max(60),
  startDate: calendarDateSchema,
  endDate: calendarDateSchema,
  isCurrent: z.boolean().default(false),
});

export const createAcademicYearRequestSchema = academicYearBaseSchema.refine(
  (value) => value.startDate < value.endDate,
  { message: "The end date must be after the start date", path: ["endDate"] },
);
export const updateAcademicYearRequestSchema = academicYearBaseSchema.partial();

// ————————————————————————————— Academic term —————————————————————————————

export const academicTermDtoSchema = z.object({
  id: objectIdSchema,
  name: z.string(),
  code: z.string(),
  academicYear: namedRefOptionalSchema,
  sequence: z.number().int().min(1).max(12),
  startDate: calendarDateSchema,
  endDate: calendarDateSchema,
  isCurrent: z.boolean(),
  status: recordStatusSchema,
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type AcademicTermDto = z.infer<typeof academicTermDtoSchema>;

const academicTermBaseSchema = z.object({
  academicYearId: objectIdSchema,
  code: z.string().trim().min(2).max(24),
  name: z.string().trim().min(2).max(80),
  sequence: z.coerce.number().int().min(1).max(12),
  startDate: calendarDateSchema,
  endDate: calendarDateSchema,
  isCurrent: z.boolean().default(false),
});

export const createAcademicTermRequestSchema = academicTermBaseSchema
  .refine((value) => value.startDate < value.endDate, {
    message: "The end date must be after the start date",
    path: ["endDate"],
  });
export const updateAcademicTermRequestSchema = academicTermBaseSchema
  .omit({ academicYearId: true })
  .partial();

// ————————————————————————————— Batch —————————————————————————————

export const batchDtoSchema = z.object({
  id: objectIdSchema,
  code: z.string(),
  name: z.string(),
  programme: namedRefOptionalSchema,
  admissionYear: z.number().int().min(1900).max(2200),
  expectedGraduationYear: z.number().int().min(1900).max(2300).nullable(),
  status: recordStatusSchema,
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type BatchDto = z.infer<typeof batchDtoSchema>;

export const createBatchRequestSchema = z.object({
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(80),
  programmeId: objectIdSchema,
  admissionYear: z.coerce.number().int().min(1900).max(2200),
  expectedGraduationYear: z.coerce.number().int().min(1900).max(2300).nullable().optional(),
});
export const updateBatchRequestSchema = createBatchRequestSchema.partial();

// ————————————————————————————— Section —————————————————————————————

export const sectionDtoSchema = z.object({
  id: objectIdSchema,
  name: z.string(),
  code: z.string(),
  batch: namedRefOptionalSchema,
  programme: namedRefOptionalSchema,
  capacity: z.number().int().min(1).max(2000).nullable(),
  advisor: namedRefOptionalSchema,
  /** Live count of active enrolments, computed by the API rather than stored. */
  studentCount: z.number().int().min(0),
  status: recordStatusSchema,
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type SectionDto = z.infer<typeof sectionDtoSchema>;

export const createSectionRequestSchema = z.object({
  batchId: objectIdSchema,
  /**
   * Short code unique within its batch. One character is permitted because a single
   * letter ("A", "B") is a normal institutional section code; the two-character minimum
   * that looked tidier would have rejected a real structure.
   */
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(1).max(60),
  capacity: z.coerce.number().int().min(1).max(2000).nullable().optional(),
  advisorFacultyId: objectIdSchema.nullable().optional(),
});
export const updateSectionRequestSchema = createSectionRequestSchema
  .omit({ batchId: true })
  .partial();

// ————————————————————————————— Queries and tree —————————————————————————————

export const listStructureQuerySchema = listQuerySchema.extend({
  status: recordStatusSchema.optional(),
  departmentId: objectIdSchema.optional(),
  programmeId: objectIdSchema.optional(),
  academicYearId: objectIdSchema.optional(),
  batchId: objectIdSchema.optional(),
});

/**
 * The whole structure in one response, used by the cascading selects in the
 * administrator portal. Returning it as a single payload avoids five sequential
 * round trips per form and is safe to cache for longer than transactional data
 * because structural records change rarely. Bounded in size by design: a
 * university has tens of programmes, not thousands.
 */
export const academicStructureTreeSchema = z.object({
  departments: z.array(departmentDtoSchema),
  programmes: z.array(programmeDtoSchema),
  academicYears: z.array(academicYearDtoSchema),
  academicTerms: z.array(academicTermDtoSchema),
  batches: z.array(batchDtoSchema),
  sections: z.array(sectionDtoSchema),
  currentTerm: academicTermDtoSchema.nullable(),
  generatedAt: instantSchema,
});
export type AcademicStructureTree = z.infer<typeof academicStructureTreeSchema>;

export const listDepartmentsQuerySchema = listQuerySchema;
export const listProgrammesQuerySchema = listQuerySchema.extend({
  departmentId: objectIdSchema.optional(),
});
export const listAcademicYearsQuerySchema = listQuerySchema;
export const listAcademicTermsQuerySchema = listQuerySchema.extend({
  academicYearId: objectIdSchema.optional(),
});
export const listBatchesQuerySchema = listQuerySchema.extend({
  programmeId: objectIdSchema.optional(),
});
export const listSectionsQuerySchema = listQuerySchema.extend({
  batchId: objectIdSchema.optional(),
  programmeId: objectIdSchema.optional(),
});

export { timestampsSchema };
