import cron, { type ScheduledTask } from "node-cron";

import type { MonitoringService } from "./monitoring.service.js";
import type { Logger } from "../../infra/logger.js";

/**
 * The scheduled attendance monitor.
 *
 * ## Why node-cron and not a queue
 *
 * The job is "look at the database and send reminders" — it holds no work item between runs,
 * so there is nothing to queue. A cron expression expresses the requirement exactly
 * ("every five minutes"), and a missed tick needs no recovery: the next one looks at the same
 * database and derives the same answer. That is also why no leader election is needed: two
 * instances both running the pass would produce identical notifications, and the dedupe key
 * would collapse them.
 *
 * ## Why it also runs once on start
 *
 * A five-minute interval alone means that after a weekend outage nothing is noticed until the
 * first tick. Running a pass immediately on boot means overdue registers are identified within
 * seconds of the service becoming available — which is the "can identify overdue submissions
 * after an application restart" requirement.
 *
 * ## Overlap protection
 *
 * A pass over a large institution can take longer than five minutes. Overlapping passes would
 * double the database load and could interleave their reads. A simple in-process flag makes
 * the next tick skip while one is running, which is sufficient because the work is idempotent
 * and the only cost of skipping is that it happens on the following tick.
 */

export interface MonitoringScheduler {
  start(): void;
  stop(): void;
  /** Exposed for the admin diagnostics endpoint and for tests. */
  runOnce(): Promise<Awaited<ReturnType<MonitoringService["run"]>>>;
  isRunning(): boolean;
}

const EVERY_FIVE_MINUTES = "*/5 * * * *";

export function createMonitoringScheduler(input: {
  readonly service: MonitoringService;
  readonly logger: Logger;
  readonly enabled: boolean;
  /** Overridable so a test can use a tighter expression or none. */
  readonly expression?: string;
}): MonitoringScheduler {
  let task: ScheduledTask | null = null;
  let inFlight = false;
  let started = false;

  async function runOnce(): Promise<Awaited<ReturnType<MonitoringService["run"]>>> {
    if (inFlight) {
      input.logger.debug("attendance monitoring pass still running; skipping this tick");
      return {
        scanned: 0,
        remindersSent: 0,
        digestsSent: 0,
        resolved: 0,
        occurrencesGenerated: 0,
        durationMs: 0,
      };
    }
    inFlight = true;
    try {
      const result = await input.service.run();
      input.logger.info(
        { durationMs: result.durationMs, reminders: result.remindersSent },
        "attendance monitoring tick finished",
      );
      return result;
    } catch (error) {
      /**
       * A failed pass must never throw into the cron callback: node-cron would log it and
       * continue, but the error would be invisible to the metrics. It is reported once, at
       * error level, with enough context to diagnose, and the next tick retries.
       */
      input.logger.error({ err: error }, "attendance monitoring pass failed");
      throw error;
    } finally {
      inFlight = false;
    }
  }

  return {
    start() {
      if (started) return;
      started = true;

      if (!input.enabled) {
        input.logger.info("attendance monitoring is disabled by configuration; scheduler not started");
        return;
      }

      const expression = input.expression ?? EVERY_FIVE_MINUTES;
      if (!cron.validate(expression)) {
        input.logger.error({ expression }, "invalid cron expression; attendance monitoring not started");
        return;
      }

      task = cron.schedule(expression, () => {
        void runOnce().catch(() => undefined);
      });
      input.logger.info({ expression }, "attendance monitoring scheduled");

      // Run once immediately so a restart does not leave overdue registers unnoticed.
      void runOnce().catch(() => undefined);
    },

    stop() {
      if (task) {
        void task.stop();
        task = null;
      }
      started = false;
      input.logger.info("attendance monitoring stopped");
    },

    runOnce,

    isRunning() {
      return inFlight;
    },
  };
}