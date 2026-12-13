import cron, { type ScheduledTask } from "node-cron";

import type { MonitoringService } from "./monitoring.service.js";
import type { Logger } from "../../infra/logger.js";


export interface MonitoringScheduler {
  start(): void;
  stop(): void;
  runOnce(): Promise<Awaited<ReturnType<MonitoringService["run"]>>>;
  isRunning(): boolean;
}

const EVERY_FIVE_MINUTES = "*/5 * * * *";

export function createMonitoringScheduler(input: {
  readonly service: MonitoringService;
  readonly logger: Logger;
  readonly enabled: boolean;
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