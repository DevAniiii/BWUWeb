import { randomUUID } from "node:crypto";

import type { JobType } from "@ams/contracts";

import type { Deps } from "../module-deps.js";
import type { JobsService } from "./jobs.service.js";
import { toId } from "../../infra/serialisation.js";


export interface JobHandlerContext {
  readonly deps: Deps;
  readonly jobId: string;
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
  tick(): Promise<boolean>;
  readonly isRunning: boolean;
  notify(): Promise<void>;
}

export interface JobRunnerOptions {
  readonly jobs: JobsService;
  readonly leaseOwner?: string;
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
  const drainWaiters: Array<() => void> = [];

  const signalKey = `${deps.env.REDIS_KEY_PREFIX}:jobs:signal`;

  async function redisNotify(): Promise<void> {
    if (transport !== "redis") return;
    try {
      await deps.cache.constructor;
      const store = (deps.cache as unknown as { store?: { available: boolean } }).store;
      if (!store?.available) return;
      await (deps.cache as unknown as {
        store: { set(key: string, value: string, ttl?: number): Promise<void> };
      }).store.set(signalKey, String(Date.now()), 60);
    } catch (error) {
      deps.logger.debug({ err: error }, "job wake-up signal failed; falling back to polling");
    }
  }

  async function processOne(): Promise<boolean> {
    const job = await jobs.claimNext(leaseOwner, leaseMs);
    if (!job) return false;

    const jobId = toId(job._id);
    const handler = handlers[job.type];

    if (!handler) {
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

  async function tick(): Promise<boolean> {
    let processedAny = false;
    while (inFlight < concurrency) {
      inFlight += 1;
      let claimed = false;
      try {
        claimed = await processOne();
      } catch (error) {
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
      if (inFlight > 0) {
        await new Promise<void>((resolve) => drainWaiters.push(resolve));
      }
      deps.logger.info("job runner stopped");
    },

    tick,
    notify: redisNotify,
  };
}
