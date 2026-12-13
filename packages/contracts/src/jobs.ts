import { z } from "zod";

import { jobStatusSchema, jobTypeSchema } from "./common/enums.js";
import { booleanQueryParamSchema, instantSchema, listQuerySchema, objectIdSchema } from "./common/primitives.js";
import { userRefSchema } from "./common/dto.js";

/**
 * Background job contracts.
 *
 * Durability decision (see docs/adr/0007-background-job-execution.md): job state
 * lives in MongoDB, not in the queue transport. The reason is concrete rather than
 * stylistic — BullMQ requires `maxmemory-policy noeviction`, and the managed Redis
 * provided for this deployment exposes an immutable `volatile-lru` policy, under
 * which queued jobs may be evicted and silently lost. Academic work must not be
 * silently lost, so the authoritative job record is a MongoDB document and the
 * worker claims it atomically with a lease. The queue transport (Redis or
 * in-process) is then only a wake-up signal and can be replaced without risking
 * data loss.
 *
 * Jobs are reserved for work that is genuinely long-running or that must be
 * retried: CSV imports above the inline threshold, large report and export
 * generation, bulk notification fan-out, and scheduled maintenance. Ordinary
 * attendance and marks submission stay synchronous precisely so the API can
 * confirm persistence before responding.
 */

export const jobDtoSchema = z.object({
  id: objectIdSchema,
  type: jobTypeSchema,
  status: jobStatusSchema,
  priority: z.number().int().min(0).max(100),
  /** 0–100, updated by the processor as it advances. */
  progress: z.number().min(0).max(100),
  attempts: z.number().int().min(0),
  maxAttempts: z.number().int().min(1),
  /** When the job becomes eligible to run again after a backoff. */
  runAt: instantSchema,
  startedAt: instantSchema.nullable(),
  finishedAt: instantSchema.nullable(),
  /** Last error, already redacted of credentials and connection strings. */
  lastError: z.string().nullable(),
  failureCode: z.string().nullable(),
  createdBy: userRefSchema.nullable(),
  /** Correlates the job with the request that enqueued it. */
  requestId: z.string().nullable(),
  /** Small, non-sensitive summary of the payload — never the raw payload. */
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
  /** Reset the attempt counter, for jobs that exhausted their retries. */
  resetAttempts: z.boolean().default(false),
});
export type RetryJobRequest = z.infer<typeof retryJobRequestSchema>;

export const jobQueueHealthSchema = z.object({
  queued: z.number().int().min(0),
  running: z.number().int().min(0),
  failed: z.number().int().min(0),
  oldestQueuedAt: instantSchema.nullable(),
  /** Transport actually in use, so degraded modes are visible to operators. */
  transport: z.enum(["redis", "inline"]),
  workerLastSeenAt: instantSchema.nullable(),
});
export type JobQueueHealth = z.infer<typeof jobQueueHealthSchema>;
