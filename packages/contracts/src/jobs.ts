import { z } from "zod";

import { jobStatusSchema, jobTypeSchema } from "./common/enums.js";
import { booleanQueryParamSchema, instantSchema, listQuerySchema, objectIdSchema } from "./common/primitives.js";
import { userRefSchema } from "./common/dto.js";


export const jobDtoSchema = z.object({
  id: objectIdSchema,
  type: jobTypeSchema,
  status: jobStatusSchema,
  priority: z.number().int().min(0).max(100),
  progress: z.number().min(0).max(100),
  attempts: z.number().int().min(0),
  maxAttempts: z.number().int().min(1),
  runAt: instantSchema,
  startedAt: instantSchema.nullable(),
  finishedAt: instantSchema.nullable(),
  lastError: z.string().nullable(),
  failureCode: z.string().nullable(),
  createdBy: userRefSchema.nullable(),
  requestId: z.string().nullable(),
  payloadSummary: z.record(z.string(), z.unknown()),
  resultSummary: z.record(z.string(), z.unknown()).nullable(),
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type JobDto = z.infer<typeof jobDtoSchema>;

export const listJobsQuerySchema = listQuerySchema.extend({
  sortBy: z.enum(["createdAt", "runAt", "updatedAt", "priority"]).default("createdAt"),
  type: jobTypeSchema.optional(),
  status: jobStatusSchema.optional(),
  failedOnly: booleanQueryParamSchema.default(false),
});
export type ListJobsQuery = z.infer<typeof listJobsQuerySchema>;

export const retryJobRequestSchema = z.object({
  reason: z.string().trim().min(3).max(300),
  resetAttempts: z.boolean().default(false),
});
export type RetryJobRequest = z.infer<typeof retryJobRequestSchema>;

export const jobQueueHealthSchema = z.object({
  queued: z.number().int().min(0),
  running: z.number().int().min(0),
  failed: z.number().int().min(0),
  oldestQueuedAt: instantSchema.nullable(),
  transport: z.enum(["redis", "inline"]),
  workerLastSeenAt: instantSchema.nullable(),
});
export type JobQueueHealth = z.infer<typeof jobQueueHealthSchema>;
