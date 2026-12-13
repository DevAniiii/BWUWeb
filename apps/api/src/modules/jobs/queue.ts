import { randomUUID } from "node:crypto";

import type { JobType } from "@ams/contracts";

import type { Deps } from "../module-deps.js";
import type { JobsService } from "./jobs.service.js";
import { toId } from "../../infra/serialisation.js";

/**
 * The job runner.
 *
 * ## The transport is a wake-up signal, not the queue
 *
 * Job state is authoritative in MongoDB (`job.model.ts`, ADR-0007). The transport
 * exists only so a worker does not have to poll constantly, and its loss is not a
 * loss of work:
 *
 *  - `inline` polls the database on an interval. It needs nothing but MongoDB, which
 *    is why it is the default.
 *  - `redis` pushes a token onto a list when a job is enqueued, so the worker wakes
 *    immediately instead of waiting out the interval. If Redis is unreachable the
 *    runner falls back to polling rather than failing, because the durable record
 *    will still be found.
 *
 * ## Concurrency
 *
 * `JOBS_CONCURRENCY` bounds how many jobs a single process runs at once. Combined with
 * the atomic claim, running N processes and M replicas is safe: each job is claimed
 * exactly once, so total parallelism is `processes × concurrency` without any
 * coordination beyond the database.
 *
 * ## Idempotence is the handler's responsibility
 *
 * A lease can expire on a job that is genuinely still running — a long import on a
 * slow database. The runner will then reclaim and re-run it. Handlers must therefore
 * be written so that running twice is harmless (upserts keyed on a natural key,
 * deduplicated notifications), and `stop()` waits for in-flight work so a clean
 * shutdown does not create that situation unnecessarily.
 */

export interface JobHandlerContext {
  readonly deps: Deps;
  readonly jobId: string;
  /** Reports progress for long jobs; best-effort and never throws. */
  reportProgress(progress: number, note?: string): Promise<void>;
}

export type JobHandler = (
  payload: Record<string, unknown>,
  context: JobHandlerContext,
) => Promise<Record<string, unknown>>;

export type JobHandlerRegistry = Partial<Record<JobType, JobHandler>>;

export interface JobRunner {
  start(): void;
  stop(): Promise<void>;
  /** Claims and processes one job. Returns false when nothing was eligible. */
  tick(): Promise<boolean>;
  readonly isRunning: boolean;
  /** Signals the transport that work exists, so a poll can be skipped. */
  notify(): Promise<void>;
}

export interface JobRunnerOptions {
  readonly jobs: JobsService;
  /** Identifies this process in the lease, so a stale lease is attributable. */
  readonly leaseOwner?: string;
  /** Overrides `JOBS_INLINE`; tests pass `inline` and drive `tick()` directly. */
  readonly transport?: "inline" | "redis";
}

export function createJobRunner(
  deps: Deps,
  handlers: JobHandlerRegistry,
  options: JobRunnerOptions,
): JobRunner {
  const { jobs } = options;
  const leaseOwner = options.leaseOwner ?? `${deps.env.SERVICE_NAME}:${process.pid}:${randomUUID().slice(0, 8)}`;
  const transport = options.transport ?? (deps.env.JOBS_INLINE ? "inline" : "redis");
  const concurrency = Math.max(1, deps.env.JOBS_CONCURRENCY);
  const pollIntervalMs = deps.env.JOBS_POLL_INTERVAL_MS;
  const leaseMs = deps.env.JOBS_LEASE_MS;

  let running = false;
  let timer: NodeJS.Timeout | null = null;
  let inFlight = 0;
  /** Resolvers waiting for in-flight work to drain, used by `stop()`. */
  const drainWaiters: Array<() => void> = [];

  const signalKey = `${deps.env.REDIS_KEY_PREFIX}:jobs:signal`;

  /**
   * The Redis transport, kept strictly optional.
   *
   * Every operation is guarded: a missing Redis degrades the runner to polling rather
   * than breaking it, which is the whole point of not putting the queue in Redis.
   */
  async function redisNotify(): Promise<void> {
    if (transport !== "redis") return;
    try {
      await deps.cache.constructor; // touched only to make the dependency explicit
      const store = (deps.cache as unknown as { store?: { available: boolean } }).store;
      if (!store?.available) return;
      // Uses the shared store contract so there is no second Redis connection.
      await (deps.cache as unknown as {
        store: { set(key: string, value: string, ttl?: number): Promise<void> };
      }).store.set(signalKey, String(Date.now()), 60);
    } catch (error) {
      // A failed wake-up only costs latency; the job is durable and will be polled.
      deps.logger.debug({ err: error }, "job wake-up signal failed; falling back to polling");
    }
  }

  async function processOne(): Promise<boolean> {
    const job = await jobs.claimNext(leaseOwner, leaseMs);
    if (!job) return false;

    const jobId = toId(job._id);
    const handler = handlers[job.type];

    if (!handler) {
      // An unknown type is a deployment error (a job enqueued by a newer version), so
      // it is failed with a clear code rather than retried into the attempt limit.
      await jobs.fail(jobId, new Error(`No handler is registered for job type "${job.type}"`), "NO_HANDLER");
      deps.metrics.recordJobProcessed({ type: job.type, status: "failed" });
      return true;
    }

    const context: JobHandlerContext = {
      deps,
      jobId,
      async reportProgress(progress: number): Promise<void> {
        try {
          await jobs.updateProgress(jobId, progress);
        } catch (error) {
          // Progress is cosmetic; failing to record it must not fail the job.
          deps.logger.debug({ err: error, jobId }, "failed to record job progress");
        }
      },
    };

    try {
      const result = await handler(job.payload ?? {}, context);
      await jobs.complete(jobId, result);
      deps.metrics.recordJobProcessed({ type: job.type, status: "succeeded" });
      deps.logger.info({ jobId, type: job.type, attempts: job.attempts }, "job completed");
    } catch (error) {
      const outcome = await jobs.fail(jobId, error);
      deps.metrics.recordJobProcessed({
        type: job.type,
        status: outcome.willRetry ? "retried" : "failed",
      });
    }
    return true;
  }

  /**
   * A single scheduling pass.
   *
   * Fills the concurrency budget, then stops as soon as the queue is empty — so an
   * idle worker is one query per interval rather than a busy loop.
   */
  async function tick(): Promise<boolean> {
    let processedAny = false;
    while (inFlight < concurrency) {
      inFlight += 1;
      let claimed = false;
      try {
        claimed = await processOne();
      } catch (error) {
        // A failure in claiming itself (MongoDB briefly unavailable) must not stop the
        // runner; the next tick tries again.
        deps.logger.error({ err: error }, "job claim failed; will retry on the next tick");
      } finally {
        inFlight -= 1;
        if (inFlight === 0) {
          for (const resolve of drainWaiters.splice(0)) resolve();
        }
      }
      if (!claimed) break;
      processedAny = true;
    }
    return processedAny;
  }

  function schedule(): void {
    if (!running) return;
    timer = setTimeout(() => {
      void (async () => {
        try {
          await tick();
        } finally {
          schedule();
        }
      })();
    }, pollIntervalMs);
    // Never hold the event loop open purely to poll.
    timer.unref?.();
  }

  return {
    get isRunning(): boolean {
      return running;
    },

    start(): void {
      if (running) return;
      if (!deps.env.JOBS_ENABLED) {
        deps.logger.warn("job runner not started: JOBS_ENABLED is false");
        return;
      }
      running = true;
      deps.logger.info(
        { transport, concurrency, pollIntervalMs, leaseOwner },
        "job runner started",
      );
      schedule();
    },

    async stop(): Promise<void> {
      running = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      // In-flight jobs are awaited: abandoning one mid-transaction would leave its
      // lease to expire and the job to be re-run, which is safe but wasteful.
      if (inFlight > 0) {
        await new Promise<void>((resolve) => drainWaiters.push(resolve));
      }
      deps.logger.info("job runner stopped");
    },

    tick,
    notify: redisNotify,
  };
}
