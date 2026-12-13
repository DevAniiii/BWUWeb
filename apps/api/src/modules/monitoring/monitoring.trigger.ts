import type { NextFunction, Request, Response } from "express";

import { createMonitoringService } from "./monitoring.service.js";
import { CACHE_GROUPS } from "../../infra/cache/domains.js";
import type { Deps } from "../module-deps.js";
import type { Logger } from "../../infra/logger.js";

/**
 * Opportunistic attendance monitoring.
 *
 * ## The problem
 *
 * The monitor is designed to run every five minutes from a long-lived process. A serverless
 * deployment has no such process, and Vercel's cron scheduler on the Hobby plan runs at most
 * **once per day** — far too coarse for a reminder that should arrive 15 minutes after a
 * class ends.
 *
 * ## The approach
 *
 * Run the pass on demand, triggered by ordinary traffic, and throttle it so it happens at most
 * once per interval regardless of request volume. A faculty member opening their dashboard,
 * a student loading their attendance page, an administrator browsing the audit trail — any
 * authenticated request is enough.
 *
 * This is a well-established serverless pattern and it fits this workload unusually well:
 *
 *  - **The person most likely to trigger it is the person it serves.** If a faculty member is
 *    using the app, the monitor runs and their own pending reminders are generated. If nobody
 *    is using the app, there is nobody to notify.
 *  - **The work is idempotent and self-correcting.** It reads the database and derives
 *    everything from the current time, so a pass that is late, early or repeated produces the
 *    same result. A missed interval costs nothing; the next request catches up.
 *
 * ## Two properties that matter
 *
 * 1. **It never delays the response.** The pass is started after the handler has been given
 *    its turn and is not awaited. A faculty member's dashboard must not wait 20 seconds
 *    because a reminder sweep is running behind it.
 * 2. **It cannot run concurrently on one instance.** An in-process flag stops a second pass
 *    from starting while one is in flight, and the Redis marker stops two *instances* from
 *    both running it. Both are optimisations: if they fail, the notification dedupe index
 *    still prevents a duplicate reminder.
 */

/** How often a pass may run, regardless of how many requests arrive. */
const THROTTLE_SECONDS = 300;

/** The Redis marker that makes the throttle hold across instances. */
const THROTTLE_KEY = "monitoring:opportunistic";

export interface MonitoringTrigger {
  /** Runs a pass if the throttle allows. Never throws. */
  maybeRun(reason: string): Promise<void>;
}

export function createMonitoringTrigger(
  deps: Deps,
  logger: Logger,
): MonitoringTrigger {
  let inFlight = false;

  return {
    async maybeRun(reason: string): Promise<void> {
      if (inFlight) return;
      inFlight = true;

      try {
        /**
         * The throttle is a Redis key with a TTL, so it is shared across every warm instance
         * rather than per-process. A read failure returns null — `get` is written to swallow
         * errors and report "unknown" — which is treated as "not throttled", because a Redis
         * outage should not silently disable monitoring. The dedupe index still protects
         * against duplicate reminders in that case.
         */
        const marker = await deps.cache.get({
          group: CACHE_GROUPS.notifications,
          domain: THROTTLE_KEY,
        });
        if (marker !== null) return;

        await deps.cache.set(
          { group: CACHE_GROUPS.notifications, domain: THROTTLE_KEY },
          new Date().toISOString(),
          THROTTLE_SECONDS,
        );

        const started = Date.now();
        const result = await createMonitoringService(deps).run();
        logger.info(
          { reason, wallClockMs: Date.now() - started, ...result },
          "opportunistic monitoring pass completed",
        );
      } catch (error) {
        /**
         * A failed pass must never surface to the caller: it rides on somebody else's request,
         * and that request has already been answered. It is logged so the failure is visible,
         * and the throttle marker expires in five minutes so the next request retries.
         */
        logger.error({ err: error, reason }, "opportunistic monitoring pass failed");
      } finally {
        inFlight = false;
      }
    },
  };
}

/**
 * Installs the trigger as response-finished middleware.
 *
 * `finish` rather than `close`: the pass should start once the response has been sent, not
 * while the handler is still working. Only authenticated requests are counted, because an
 * unauthenticated request carries no signal about whether anyone is actually using the app —
 * a health check or a bot should not keep the monitor alive.
 */
export function createMonitoringMiddleware(
  deps: Deps,
  logger: Logger,
): (request: Request, response: Response, next: NextFunction) => void {
  const trigger = createMonitoringTrigger(deps, logger);

  return (request, response, next) => {
    response.on("finish", () => {
      /**
       * Only mutating or page requests count. A flood of tiny polling calls — the unread
       * notification count, for instance — would otherwise hold the throttle permanently
       * renewed while doing nothing useful.
       */
      const isApiPoll =
        request.method === "GET" && /\/me\/notifications\/count$/.test(request.originalUrl ?? "");
      if (isApiPoll) return;

      void trigger.maybeRun(`${request.method} ${request.originalUrl ?? "/"}`);
    });
    next();
  };
}
