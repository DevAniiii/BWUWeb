import { z } from "zod";

import { recordStatusSchema } from "./common/enums.js";
import { objectIdSchema, calendarDateSchema, instantSchema, listQuerySchema } from "./common/primitives.js";
import { namedRefOptionalSchema, timestampsSchema } from "./common/dto.js";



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


export const sectionDtoSchema = z.object({
  id: objectIdSchema,
  name: z.string(),
  code: z.string(),
  batch: namedRefOptionalSchema,
  programme: namedRefOptionalSchema,
  capacity: z.number().int().min(1).max(2000).nullable(),
  advisor: namedRefOptionalSchema,
  studentCount: z.number().int().min(0),
  status: recordStatusSchema,
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type SectionDto = z.infer<typeof sectionDtoSchema>;

export const createSectionRequestSchema = z.object({
  batchId: objectIdSchema,
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(1).max(60),
  capacity: z.coerce.number().int().min(1).max(2000).nullable().optional(),
  advisorFacultyId: objectIdSchema.nullable().optional(),
});
export const updateSectionRequestSchema = createSectionRequestSchema
  .omit({ batchId: true })
  .partial();


export const listStructureQuerySchema = listQuerySchema.extend({
  status: recordStatusSchema.optional(),
  departmentId: objectIdSchema.optional(),
  programmeId: objectIdSchema.optional(),
  academicYearId: objectIdSchema.optional(),
  batchId: objectIdSchema.optional(),
});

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
