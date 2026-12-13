import { z } from "zod";

import { correctionResourceTypeSchema, correctionStatusSchema } from "./common/enums.js";
import { booleanQueryParamSchema, instantSchema, listQuerySchema, objectIdSchema, reasonSchema } from "./common/primitives.js";
import { userRefSchema } from "./common/dto.js";


export const correctionProposedValueSchema = z.object({
  status: z.string().min(1).max(40),
  marks: z.number().min(0).nullable().default(null),
});
export type CorrectionProposedValue = z.infer<typeof correctionProposedValueSchema>;

export const correctionRequestDtoSchema = z.object({
  id: objectIdSchema,
  resourceType: correctionResourceTypeSchema,
  resourceId: objectIdSchema,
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
  pendingOnly: booleanQueryParamSchema.default(false),
  mine: booleanQueryParamSchema.default(false),
});
export type ListCorrectionRequestsQuery = z.infer<typeof listCorrectionRequestsQuerySchema>;
