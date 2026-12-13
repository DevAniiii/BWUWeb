import { z } from "zod";

import { correctionResourceTypeSchema, correctionStatusSchema } from "./common/enums.js";
import { booleanQueryParamSchema, instantSchema, listQuerySchema, objectIdSchema, reasonSchema } from "./common/primitives.js";
import { userRefSchema } from "./common/dto.js";

/**
 * Correction workflow contracts.
 *
 * Attendance and published marks become read-only after a defined window. Beyond
 * it, the original recorder cannot simply edit history: they raise a request, an
 * administrator reviews it, and only an approval writes the change — with both
 * the request and the applied change audited.
 *
 * `proposedValue` is stored as a small, typed payload rather than free text so an
 * approval can be applied mechanically without re-interpretation, and so an
 * administrator can see exactly what would change before approving.
 */

export const correctionProposedValueSchema = z.object({
  /** Attendance: present | absent | late | excused. Marks: graded | absent | … */
  status: z.string().min(1).max(40),
  /** Marks only; null when the proposed status carries no mark. */
  marks: z.number().min(0).nullable().default(null),
});
export type CorrectionProposedValue = z.infer<typeof correctionProposedValueSchema>;

export const correctionRequestDtoSchema = z.object({
  id: objectIdSchema,
  resourceType: correctionResourceTypeSchema,
  resourceId: objectIdSchema,
  /** Human-readable context so a reviewer does not have to open the record. */
  context: z.object({
    studentName: z.string().nullable(),
    enrollmentNumber: z.string().nullable(),
    courseCode: z.string().nullable(),
    courseTitle: z.string().nullable(),
    sessionDate: z.string().nullable(),
    assessmentTitle: z.string().nullable(),
    currentStatus: z.string().nullable(),
    currentMarks: z.number().nullable(),
    maxMarks: z.number().nullable(),
  }),
  proposedValue: correctionProposedValueSchema,
  reason: z.string(),
  status: correctionStatusSchema,
  requestedBy: userRefSchema.nullable(),
  requestedAt: instantSchema,
  reviewedBy: userRefSchema.nullable(),
  reviewedAt: instantSchema.nullable(),
  reviewNote: z.string().nullable(),
  /** Populated when an approval was applied to the record. */
  appliedAt: instantSchema.nullable(),
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type CorrectionRequestDto = z.infer<typeof correctionRequestDtoSchema>;

export const createCorrectionRequestSchema = z.object({
  resourceType: correctionResourceTypeSchema,
  resourceId: objectIdSchema,
  proposedValue: correctionProposedValueSchema,
  reason: reasonSchema,
});
export type CreateCorrectionRequest = z.infer<typeof createCorrectionRequestSchema>;

export const reviewCorrectionRequestSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  reviewNote: z.string().trim().min(3).max(1000),
  /** Required for approvals that change marks, so the trail is complete. */
  applyImmediately: z.boolean().default(true),
});
export type ReviewCorrectionRequest = z.infer<typeof reviewCorrectionRequestSchema>;

export const withdrawCorrectionRequestSchema = z.object({
  reason: z.string().trim().min(3).max(300),
});

export const listCorrectionRequestsQuerySchema = listQuerySchema.extend({
  sortBy: z.enum(["requestedAt", "reviewedAt", "status"]).default("requestedAt"),
  status: correctionStatusSchema.optional(),
  resourceType: correctionResourceTypeSchema.optional(),
  requestedByUserId: objectIdSchema.optional(),
  /** Convenience for the reviewer inbox. */
  pendingOnly: booleanQueryParamSchema.default(false),
  /** Restrict to requests the caller raised. */
  mine: booleanQueryParamSchema.default(false),
});
export type ListCorrectionRequestsQuery = z.infer<typeof listCorrectionRequestsQuerySchema>;
