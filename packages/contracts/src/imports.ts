import { z } from "zod";

import { importKindSchema, jobStatusSchema } from "./common/enums.js";
import { instantSchema, listQuerySchema, objectIdSchema } from "./common/primitives.js";
import { userRefSchema } from "./common/dto.js";

/**
 * Bulk-import contracts.
 *
 * Imports are always two-phase: **preview** parses and validates the file without
 * writing anything, then **commit** applies the rows that passed. A registrar who
 * uploads 800 students needs to see the 12 broken rows before anything exists in
 * the database — a single-phase import that half-succeeds is the worst possible
 * outcome, because the operator cannot tell what to re-run.
 *
 * The preview is durable (stored server-side), so the commit re-validates against
 * current data rather than trusting a client-supplied payload: between preview and
 * commit another administrator may have created the same enrolment number.
 */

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

/** Required columns per import kind; a missing one fails preview immediately. */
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
  /** 1-based line number in the uploaded file, excluding the header. */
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
  /** The offending value, truncated. Never contains anything but file content. */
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
  /** Headers found in the file, so the operator can confirm column mapping. */
  detectedColumns: z.array(z.string()),
  missingColumns: z.array(z.string()),
  unknownColumns: z.array(z.string()),
  errors: z.array(importRowErrorSchema),
  /** First few valid rows, for a confidence check before committing. */
  sample: z.array(importPreviewRowSchema),
  createdAt: instantSchema,
  expiresAt: instantSchema,
  /** False when anything at all failed validation. */
  committable: z.boolean(),
  createdBy: userRefSchema.nullable(),
});
export type ImportPreview = z.infer<typeof importPreviewSchema>;

export const importCommitRequestSchema = z.object({
  /**
   * Commit valid rows even when some rows failed. Off by default so a partially
   * understood file is not imported by accident.
   */
  skipInvalidRows: z.boolean().default(false),
  /** Generate a temporary password for each new account when no password column exists. */
  generatePasswords: z.boolean().default(true),
  /** Enrol students / assign faculty into the referenced offerings as part of the import. */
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
  /** Only returned once, immediately after a commit that created accounts. */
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
