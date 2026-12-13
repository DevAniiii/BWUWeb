import { z } from "zod";

import { importKindSchema, jobStatusSchema } from "./common/enums.js";
import { instantSchema, listQuerySchema, objectIdSchema } from "./common/primitives.js";
import { userRefSchema } from "./common/dto.js";


export const IMPORT_COLUMN_SPECS: Record<string, readonly string[]> = {
  students: [
    "fullName",
    "email",
    "enrollmentNumber",
    "programmeCode",
    "batchCode",
    "sectionCode",
    "admissionYear",
    "phone",
    "dateOfBirth",
    "guardianName",
    "guardianPhone",
  ],
  faculty: [
    "fullName",
    "email",
    "employeeCode",
    "departmentCode",
    "designation",
    "phone",
    "joiningDate",
  ],
  enrolments: ["enrollmentNumber", "courseCode", "termCode", "sectionCode"],
  faculty_assignments: ["employeeCode", "courseCode", "termCode", "sectionCode", "role"],
} as const;

export const IMPORT_REQUIRED_COLUMNS: Record<string, readonly string[]> = {
  students: [
    "fullName",
    "email",
    "enrollmentNumber",
    "programmeCode",
    "batchCode",
    "sectionCode",
    "admissionYear",
  ],
  faculty: ["fullName", "email", "employeeCode", "departmentCode"],
  enrolments: ["enrollmentNumber", "courseCode", "termCode", "sectionCode"],
  faculty_assignments: ["employeeCode", "courseCode", "termCode", "sectionCode"],
} as const;

export const MAX_IMPORT_ROWS = 20000;
export const MAX_IMPORT_FILE_BYTES = 8 * 1024 * 1024;

export const importRowErrorSchema = z.object({
  row: z.number().int().min(1),
  column: z.string().nullable(),
  code: z.enum([
    "missing_required",
    "invalid_format",
    "duplicate_in_file",
    "duplicate_existing",
    "unknown_reference",
    "ambiguous_reference",
    "out_of_range",
    "too_long",
  ]),
  message: z.string(),
  value: z.string().nullable(),
});
export type ImportRowError = z.infer<typeof importRowErrorSchema>;

export const importPreviewRowSchema = z.object({
  row: z.number().int().min(1),
  values: z.record(z.string(), z.string().nullable()),
});

export const importPreviewSchema = z.object({
  importId: objectIdSchema,
  kind: importKindSchema,
  fileName: z.string(),
  fileSizeBytes: z.number().int().min(0),
  totalRows: z.number().int().min(0),
  validRows: z.number().int().min(0),
  errorRows: z.number().int().min(0),
  duplicateRows: z.number().int().min(0),
  detectedColumns: z.array(z.string()),
  missingColumns: z.array(z.string()),
  unknownColumns: z.array(z.string()),
  errors: z.array(importRowErrorSchema),
  sample: z.array(importPreviewRowSchema),
  createdAt: instantSchema,
  expiresAt: instantSchema,
  committable: z.boolean(),
  createdBy: userRefSchema.nullable(),
});
export type ImportPreview = z.infer<typeof importPreviewSchema>;

export const importCommitRequestSchema = z.object({
  skipInvalidRows: z.boolean().default(false),
  generatePasswords: z.boolean().default(true),
  dryRun: z.boolean().default(false),
});
export type ImportCommitRequest = z.infer<typeof importCommitRequestSchema>;

export const importSummarySchema = z.object({
  importId: objectIdSchema,
  kind: importKindSchema,
  status: z.enum(["previewed", "committing", "completed", "failed", "expired"]),
  jobId: objectIdSchema.nullable(),
  created: z.number().int().min(0),
  updated: z.number().int().min(0),
  skipped: z.number().int().min(0),
  failed: z.number().int().min(0),
  errorCount: z.number().int().min(0),
  generatedCredentials: z
    .array(
      z.object({
        identifier: z.string(),
        email: z.string().nullable(),
        temporaryPassword: z.string(),
      }),
    )
    .max(MAX_IMPORT_ROWS)
    .optional(),
  startedAt: instantSchema.nullable(),
  finishedAt: instantSchema.nullable(),
  failureReason: z.string().nullable(),
  fileName: z.string(),
  totalRows: z.number().int().min(0),
  createdAt: instantSchema,
  createdBy: userRefSchema.nullable(),
});
export type ImportSummary = z.infer<typeof importSummarySchema>;

export const listImportsQuerySchema = listQuerySchema.extend({
  kind: importKindSchema.optional(),
  status: z
    .enum(["previewed", "committing", "completed", "failed", "expired"])
    .optional(),
});

export const importJobStatusSchema = z.object({
  jobId: objectIdSchema,
  status: jobStatusSchema,
  progress: z.number().min(0).max(100),
  processedRows: z.number().int().min(0),
  totalRows: z.number().int().min(0),
});
