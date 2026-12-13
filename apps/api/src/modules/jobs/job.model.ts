import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import { JOB_STATUSES, JOB_TYPES } from "@ams/contracts";

import { COLLECTIONS, baseSchemaOptions, type TimestampFields } from "../../infra/db/schema-conventions.js";

/**
 * The durable job record.
 *
 * ## Why job state lives in MongoDB rather than in the queue transport
 *
 * BullMQ requires `maxmemory-policy noeviction` so that a queued job cannot be
 * evicted while it waits. The managed Redis this deployment targets exposes an
 * **immutable** `volatile-lru` policy, under which any key with a TTL may be evicted
 * under memory pressure — which would silently drop queued work. Academic imports and
 * report generation must not be silently lost, so the authoritative job record is a
 * MongoDB document and the transport is only a wake-up signal.
 *
 * This is ADR-0007. The practical consequences:
 *
 *  - A job survives a Redis restart, an eviction, or Redis being absent entirely.
 *  - Claiming is a single atomic `findOneAndUpdate`, so N workers cannot double-run a
 *    job — the same guarantee BullMQ provides, without the policy dependency.
 *  - The transport (Redis signal or in-process poll) is swappable, because nothing
 *    durable lives in it.
 *
 * ## The lease
 *
 * `leaseOwner` + `leaseExpiresAt` are what make a crashed worker recoverable. A worker
 * killed mid-job leaves a `running` record; once the lease expires, `recoverStaleLeases`
 * returns it to `queued` (subject to the attempt budget), so the work is retried rather
 * than stuck forever. A lease shorter than the slowest job would cause duplicate
 * execution, which is why `JOBS_LEASE_MS` defaults generously and every handler is
 * written to be idempotent regardless.
 */

export interface JobFields extends TimestampFields {
  type: (typeof JOB_TYPES)[number];
  status: (typeof JOB_STATUSES)[number];
  /** Higher runs first; ties broken by `runAt`. */
  priority: number;
  /** 0–100, advanced by the handler so an operator can see progress. */
  progress: number;
  attempts: number;
  maxAttempts: number;
  /** Not eligible to run before this instant; also the backoff schedule. */
  runAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  /** Already redacted of credentials before it is written. */
  lastError: string | null;
  failureCode: string | null;

  createdByUserId: Types.ObjectId | null;
  requestId: string | null;

  /**
   * The handler's input. Never returned by the API — the DTO exposes
   * `payloadSummary` instead, because a payload may contain a file path or an
   * identifier that should not be enumerable.
   */
  payload: Record<string, unknown>;
  /** A small, deliberately non-sensitive description for the admin list. */
  payloadSummary: Record<string, unknown>;
  resultSummary: Record<string, unknown> | null;

  leaseOwner: string | null;
  leaseExpiresAt: Date | null;

  /** Natural key that collapses an equivalent enqueue, e.g. one shortage alert. */
  dedupeKey: string | null;
}

const jobSchema = new Schema<JobFields>(
  {
    type: { type: String, required: true, enum: JOB_TYPES as unknown as string[] },
    status: {
      type: String,
      required: true,
      enum: JOB_STATUSES as unknown as string[],
      default: "queued",
    },
    priority: { type: Number, required: true, default: 0, min: 0, max: 100 },
    progress: { type: Number, required: true, default: 0, min: 0, max: 100 },
    attempts: { type: Number, required: true, default: 0, min: 0 },
    maxAttempts: { type: Number, required: true, default: 5, min: 1, max: 20 },
    runAt: { type: Date, required: true, default: () => new Date() },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    lastError: { type: String, default: null, maxlength: 4000 },
    failureCode: { type: String, default: null, maxlength: 64 },

    createdByUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    requestId: { type: String, default: null, maxlength: 128 },

    payload: { type: Schema.Types.Mixed, required: true, default: () => ({}) },
    payloadSummary: { type: Schema.Types.Mixed, required: true, default: () => ({}) },
    resultSummary: { type: Schema.Types.Mixed, default: null },

    leaseOwner: { type: String, default: null, maxlength: 128 },
    leaseExpiresAt: { type: Date, default: null },

    dedupeKey: { type: String, default: null, maxlength: 200 },
  },
  baseSchemaOptions,
);

/**
 * The claim query.
 *
 * `{ status, runAt, priority }` in this order serves
 * `find({status:'queued', runAt:{$lte:now}}).sort({priority:-1, runAt:1})` as an
 * index-only scan: the equality on `status` bounds the range, and the sort is
 * satisfied by the index rather than an in-memory sort. Without it, every claim by
 * every worker would sort the whole queue.
 */
jobSchema.index({ status: 1, runAt: 1, priority: -1 }, { name: "claim" });
/** Administrator filtering by type and state. */
jobSchema.index({ type: 1, status: 1 }, { name: "type_status" });
/** "Jobs I started", newest first. */
jobSchema.index({ createdByUserId: 1, createdAt: -1 }, { name: "creator_created" });
/** Stale-lease recovery scans for leases that have expired. */
jobSchema.index({ leaseExpiresAt: 1 }, { name: "lease_expiry", sparse: true });
/**
 * Partial unique index: two equivalent enqueues collapse into one job while it is
 * still live, but a *completed* job no longer participates, so the same work can
 * legitimately be requested again later.
 */
jobSchema.index(
  { dedupeKey: 1 },
  {
    unique: true,
    name: "uniq_dedupe",
    partialFilterExpression: { dedupeKey: { $type: "string" }, status: { $in: ["queued", "running"] } },
  },
);

export type JobDocument = HydratedDocument<JobFields>;

export const JobModel = model<JobFields>("Job", jobSchema, COLLECTIONS.jobs);

export const DEFAULT_JOB_MAX_ATTEMPTS = 5;
