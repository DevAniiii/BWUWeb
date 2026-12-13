import { Types, type QueryFilter } from "mongoose";

import {
  buildPaginationMeta,
  type JobDto,
  type JobQueueHealth,
  type JobStatus,
  type JobType,
  type ListJobsQuery,
  type PaginatedResponse,
  type RetryJobRequest,
} from "@ams/contracts";

import type { Deps } from "../module-deps.js";
import { conflict, invalidStateTransition, notFound } from "../../infra/errors/app-error.js";
import { requireIso, toId, toUserRef } from "../../infra/serialisation.js";
import { DEFAULT_JOB_MAX_ATTEMPTS, JobModel, type JobFields } from "./job.model.js";

/**
 * The job service.
 *
 * Everything here operates on the MongoDB record, because that is the authoritative
 * state. See `job.model.ts` for why, and `docs/adr/0007-background-job-execution.md`
 * for the full reasoning.
 *
 * The one operation worth reading closely is `claimNext`. It is a **single** atomic
 * `findOneAndUpdate` that transitions a job from `queued` to `running` and stamps the
 * lease in the same operation. A read-then-write — find an eligible job, then update
 * it — would let two workers observe the same job and both execute it, which for an
 * attendance-shortage notification means every student is told twice.
 */

export interface EnqueueJobInput {
  readonly type: JobType;
  readonly payload: Record<string, unknown>;
  readonly payloadSummary?: Record<string, unknown>;
  readonly priority?: number;
  readonly runAt?: Date;
  readonly maxAttempts?: number;
  readonly dedupeKey?: string | null;
  readonly createdByUserId?: string | null;
  readonly requestId?: string | null;
}

export class JobServiceError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "JobServiceError";
    this.code = code;
  }
}

/** A lean job document, as returned by a claim. */
export type JobRecord = JobFields & { _id: Types.ObjectId };

export interface JobsService {
  enqueue(input: EnqueueJobInput): Promise<{ id: string; coalesced: boolean }>;
  /** Returns a lean record: the declared fields plus the document identifier. */
  claimNext(leaseOwner: string, leaseMs: number): Promise<JobRecord | null>;
  complete(jobId: string, resultSummary: Record<string, unknown>): Promise<void>;
  fail(jobId: string, error: unknown, failureCode?: string): Promise<{ willRetry: boolean; attempts: number }>;
  updateProgress(jobId: string, progress: number): Promise<void>;
  recoverStaleLeases(): Promise<number>;
  get(jobId: string): Promise<JobDto>;
  list(query: ListJobsQuery): Promise<PaginatedResponse<JobDto>>;
  retry(jobId: string, input: RetryJobRequest, actorUserId: string): Promise<JobDto>;
  cancel(jobId: string, actorUserId: string): Promise<JobDto>;
  queueHealth(): Promise<JobQueueHealth>;
  /** Retention: removes terminal records older than the configured window. */
  pruneOldJobs(retentionDays: number): Promise<number>;
  toDto(document: JobFields & { _id: unknown }): JobDto;
}

/**
 * Exponential backoff with jitter.
 *
 * Exported because it is the one piece of arithmetic here worth testing directly, and
 * because a retry schedule that is wrong is a self-inflicted outage: without jitter,
 * a batch of jobs that failed at the same instant retries at the same instant forever.
 *
 * `base * 2^attempts`, capped, spread by ±20%.
 */
export function backoffDelayMs(attempts: number, baseMs = 30_000, capMs = 30 * 60_000): number {
  const exponential = Math.min(capMs, baseMs * 2 ** Math.max(0, attempts - 1));
  const jitter = exponential * 0.2 * (Math.random() * 2 - 1);
  return Math.max(1_000, Math.round(exponential + jitter));
}

/** True when the attempt budget is exhausted, which makes the failure terminal. */
export function isTerminalFailure(attempts: number, maxAttempts: number): boolean {
  return attempts >= maxAttempts;
}

export function createJobsService(deps: Deps): JobsService {
  function toDto(document: JobFields & { _id: unknown }): JobDto {
    return {
      id: toId(document._id),
      type: document.type,
      status: document.status,
      priority: document.priority,
      progress: document.progress,
      attempts: document.attempts,
      maxAttempts: document.maxAttempts,
      runAt: requireIso(document.runAt),
      startedAt: toIsoOrNull(document.startedAt),
      finishedAt: toIsoOrNull(document.finishedAt),
      lastError: document.lastError,
      failureCode: document.failureCode,
      createdBy: toUserRef({ _id: document.createdByUserId }),
      requestId: document.requestId,
      // `payload` is deliberately omitted: it may contain a storage path or an
      // identifier list that should not be enumerable through the admin API.
      payloadSummary: document.payloadSummary ?? {},
      resultSummary: document.resultSummary,
      createdAt: requireIso(document.createdAt),
      updatedAt: requireIso(document.updatedAt),
    };
  }

  function toIsoOrNull(value: Date | null | undefined): string | null {
    return value ? requireIso(value) : null;
  }

  /**
   * Enqueues a job, collapsing an equivalent live job when a `dedupeKey` is supplied.
   *
   * The partial unique index is what actually enforces this; a duplicate insert is
   * caught and reported as `coalesced` rather than surfacing as an error, so a caller
   * that fans out the same notification twice does not have to know.
   */
  async function enqueue(input: EnqueueJobInput): Promise<{ id: string; coalesced: boolean }> {
    const document = {
      type: input.type,
      status: "queued" as const,
      priority: input.priority ?? 0,
      progress: 0,
      attempts: 0,
      maxAttempts: input.maxAttempts ?? deps.env.JOBS_MAX_ATTEMPTS ?? DEFAULT_JOB_MAX_ATTEMPTS,
      runAt: input.runAt ?? new Date(),
      startedAt: null,
      finishedAt: null,
      lastError: null,
      failureCode: null,
      createdByUserId: input.createdByUserId ?? null,
      requestId: input.requestId ?? null,
      payload: input.payload,
      payloadSummary: input.payloadSummary ?? {},
      resultSummary: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      dedupeKey: input.dedupeKey ?? null,
    };

    try {
      const created = await JobModel.create(document);
      return { id: toId(created._id), coalesced: false };
    } catch (error) {
      if (isDuplicateKey(error) && input.dedupeKey) {
        const existing = await JobModel.findOne({
          dedupeKey: input.dedupeKey,
          status: { $in: ["queued", "running"] },
        }).lean();
        if (existing) return { id: toId(existing._id), coalesced: true };
      }
      throw error;
    }
  }

  /**
   * Atomically claims the next eligible job.
   *
   * `findOneAndUpdate` with a filter on `status: 'queued'` is the whole concurrency
   * story: MongoDB applies the update to exactly one matching document, so of N
   * workers racing, exactly one transitions the job to `running`. The losers match
   * nothing and move on. There is no window between observing and claiming.
   */
  async function claimNext(leaseOwner: string, leaseMs: number): Promise<JobRecord | null> {
    const now = new Date();
    const claimed = await JobModel.findOneAndUpdate(
      { status: "queued", runAt: { $lte: now } },
      {
        $set: {
          status: "running",
          leaseOwner,
          leaseExpiresAt: new Date(now.getTime() + leaseMs),
          startedAt: now,
        },
        $inc: { attempts: 1 },
      },
      {
        // Priority first, then the job that has been waiting longest.
        sort: { priority: -1, runAt: 1 },
        new: true,
      },
    ).lean();

    return (claimed) ?? null;
  }

  async function complete(jobId: string, resultSummary: Record<string, unknown>): Promise<void> {
    await JobModel.updateOne(
      { _id: jobId },
      {
        $set: {
          status: "succeeded",
          finishedAt: new Date(),
          progress: 100,
          resultSummary,
          leaseOwner: null,
          leaseExpiresAt: null,
          lastError: null,
          failureCode: null,
        },
      },
    );
  }

  /**
   * Records a failure and schedules a retry, or marks the job terminally failed.
   *
   * The error message is truncated and stored on the record so an operator can see
   * *why* without trawling logs. It is the handler's responsibility to have redacted
   * credentials before throwing; the truncation here is the last line of defence
   * against a driver dumping an entire connection string into the field.
   */
  async function fail(
    jobId: string,
    error: unknown,
    failureCode?: string,
  ): Promise<{ willRetry: boolean; attempts: number }> {
    const current = await JobModel.findById(jobId).lean();
    if (!current) return { willRetry: false, attempts: 0 };

    const message = (error instanceof Error ? error.message : String(error)).slice(0, 4000);
    const terminal = isTerminalFailure(current.attempts, current.maxAttempts);

    if (terminal) {
      await JobModel.updateOne(
        { _id: jobId },
        {
          $set: {
            status: "failed",
            finishedAt: new Date(),
            lastError: message,
            failureCode: failureCode ?? "HANDLER_ERROR",
            leaseOwner: null,
            leaseExpiresAt: null,
          },
        },
      );
      deps.logger.error(
        { jobId, type: current.type, attempts: current.attempts, err: error },
        "background job failed permanently",
      );
      return { willRetry: false, attempts: current.attempts };
    }

    await JobModel.updateOne(
      { _id: jobId },
      {
        $set: {
          status: "queued",
          runAt: new Date(Date.now() + backoffDelayMs(current.attempts)),
          lastError: message,
          failureCode: failureCode ?? "HANDLER_ERROR",
          leaseOwner: null,
          leaseExpiresAt: null,
        },
      },
    );
    deps.logger.warn(
      { jobId, type: current.type, attempts: current.attempts, maxAttempts: current.maxAttempts },
      "background job failed; retry scheduled with backoff",
    );
    return { willRetry: true, attempts: current.attempts };
  }

  async function updateProgress(jobId: string, progress: number): Promise<void> {
    await JobModel.updateOne(
      { _id: jobId },
      { $set: { progress: Math.max(0, Math.min(100, Math.round(progress))) } },
    );
  }

  /**
   * Returns jobs whose worker died to the queue.
   *
   * A job is stale when it is `running` but its lease has expired. It goes back to
   * `queued` only if it still has attempts left; otherwise it is failed, because
   * retrying forever would hide a handler that panics on every input.
   */
  async function recoverStaleLeases(): Promise<number> {
    const now = new Date();
    const stale = await JobModel.find({
      status: "running",
      leaseExpiresAt: { $lt: now },
    }).lean();

    let recovered = 0;
    for (const job of stale) {
      if (isTerminalFailure(job.attempts, job.maxAttempts)) {
        await JobModel.updateOne(
          { _id: job._id },
          {
            $set: {
              status: "failed",
              finishedAt: now,
              failureCode: "LEASE_EXPIRED",
              lastError:
                "The worker holding this job stopped responding and the attempt budget is exhausted",
              leaseOwner: null,
              leaseExpiresAt: null,
            },
          },
        );
      } else {
        await JobModel.updateOne(
          { _id: job._id },
          {
            $set: {
              status: "queued",
              runAt: now,
              failureCode: "LEASE_EXPIRED",
              lastError: "The worker holding this job stopped responding; requeued",
              leaseOwner: null,
              leaseExpiresAt: null,
            },
          },
        );
        recovered += 1;
      }
    }

    if (stale.length > 0) {
      deps.logger.warn({ stale: stale.length, recovered }, "recovered jobs with expired leases");
    }
    return recovered;
  }

  async function get(jobId: string): Promise<JobDto> {
    if (!Types.ObjectId.isValid(jobId)) throw notFound("Job", jobId);
    const document = await JobModel.findById(jobId).lean();
    if (!document) throw notFound("Job", jobId);
    return toDto(document);
  }

  async function list(query: ListJobsQuery): Promise<PaginatedResponse<JobDto>> {
    const filter: QueryFilter<JobFields> = {};
    if (query.type) filter.type = query.type;
    if (query.status) filter.status = query.status;
    if (query.failedOnly) filter.status = "failed";
    if (query.search) {
      const term = query.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").slice(0, 120);
      filter.lastError = { $regex: term, $options: "i" };
    }

    const sortField = query.sortBy === "runAt" ? "runAt" : query.sortBy === "priority" ? "priority" : "createdAt";
    const direction = query.sortDir === "asc" ? 1 : -1;
    const skip = (query.page - 1) * query.pageSize;

    const [rows, total] = await Promise.all([
      JobModel.find(filter)
        .sort({ [sortField]: direction, _id: -1 })
        .skip(skip)
        .limit(query.pageSize)
        .lean(),
      JobModel.countDocuments(filter),
    ]);

    return {
      data: rows.map((row) => toDto(row as JobFields & { _id: unknown })),
      meta: { pagination: buildPaginationMeta(query.page, query.pageSize, total) },
    };
  }

  /**
   * Requeues a job.
   *
   * Only a terminal job may be retried — a queued or running job is already going to
   * run, and resetting it would duplicate the work. `resetAttempts` is offered because
   * the most common reason a job needs a manual retry is that it failed for a
   * transient reason after exhausting its budget.
   */
  async function retry(jobId: string, input: RetryJobRequest, actorUserId: string): Promise<JobDto> {
    const job = await JobModel.findById(jobId);
    if (!job) throw notFound("Job", jobId);
    if (job.status === "queued" || job.status === "running") {
      throw invalidStateTransition(
        `This job is ${job.status}. Only a finished job can be retried.`,
      );
    }

    job.status = "queued";
    job.runAt = new Date();
    job.progress = 0;
    job.startedAt = null;
    job.finishedAt = null;
    job.leaseOwner = null;
    job.leaseExpiresAt = null;
    if (input.resetAttempts) job.attempts = 0;

    await job.save();

    await deps.audit.record({
      action: "job.retried",
      resourceType: "Job",
      resourceId: jobId,
      resourceLabel: job.type,
      actor: { userId: actorUserId, role: null, name: null },
      changes: [{ field: "status", before: "failed", after: "queued" }],
      reason: input.reason,
    });

    return toDto(job.toObject());
  }

  async function cancel(jobId: string, actorUserId: string): Promise<JobDto> {
    const job = await JobModel.findById(jobId);
    if (!job) throw notFound("Job", jobId);
    if (job.status === "succeeded" || job.status === "cancelled") {
      throw conflict(`This job is already ${job.status}`);
    }

    const previous = job.status;
    job.status = "cancelled";
    job.finishedAt = new Date();
    job.leaseOwner = null;
    job.leaseExpiresAt = null;
    await job.save();

    await deps.audit.record({
      action: "job.cancelled",
      resourceType: "Job",
      resourceId: jobId,
      resourceLabel: job.type,
      actor: { userId: actorUserId, role: null, name: null },
      changes: [{ field: "status", before: previous, after: "cancelled" }],
      reason: "Cancelled by administrator",
    });

    return toDto(job.toObject());
  }

  async function queueHealth(): Promise<JobQueueHealth> {
    const [queued, running, failed, oldest] = await Promise.all([
      JobModel.countDocuments({ status: "queued" }),
      JobModel.countDocuments({ status: "running" }),
      JobModel.countDocuments({ status: "failed" }),
      JobModel.findOne({ status: "queued" }).sort({ runAt: 1 }).select("runAt").lean(),
    ]);

    return {
      queued,
      running,
      failed,
      oldestQueuedAt: oldest?.runAt ? requireIso(oldest.runAt) : null,
      // The transport is a wake-up signal only; MongoDB holds the state either way.
      transport: deps.env.JOBS_INLINE ? "inline" : "redis",
      workerLastSeenAt: running > 0 ? new Date().toISOString() : null,
    };
  }

  async function pruneOldJobs(retentionDays: number): Promise<number> {
    if (retentionDays <= 0) return 0;
    const cutoff = new Date(Date.now() - retentionDays * 86_400_000);
    const result = await JobModel.deleteMany({
      status: { $in: ["succeeded", "failed", "cancelled"] },
      finishedAt: { $lt: cutoff },
    });
    return result.deletedCount ?? 0;
  }

  return {
    enqueue,
    claimNext,
    complete,
    fail,
    updateProgress,
    recoverStaleLeases,
    get,
    list,
    retry,
    cancel,
    queueHealth,
    pruneOldJobs,
    toDto,
  };
}

function isDuplicateKey(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && (error as { code?: unknown }).code === 11000
  );
}

export type { JobStatus, JobType };
