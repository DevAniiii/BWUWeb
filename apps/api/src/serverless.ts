import type { IncomingMessage, ServerResponse } from "node:http";

import { config as loadDotenv } from "dotenv";

/**
 * Vercel serverless entry point for the API.
 *
 * ## Why this file exists separately from `main.ts`
 *
 * `main.ts` is a **process**: it loads configuration, opens connection pools, starts a
 * listener, installs signal handlers and starts a cron schedule. None of that is meaningful
 * in a serverless function, which is created on demand, frozen between requests and destroyed
 * without notice. Importing `main.ts` here would open a database connection on every cold
 * start and then leak it.
 *
 * This module instead builds the Express app **once per warm instance** and hands it to the
 * platform. Connection reuse is the whole game in serverless: a function that reconnects to
 * Atlas on every invocation exhausts the cluster's connection limit under trivial load, so
 * the container is memoised in a module-level promise and reused for every subsequent
 * request handled by the same instance.
 *
 * ## What had to change for serverless
 *
 * - **The cron scheduler is not started.** There is no long-lived process to hold one. The
 *   monitoring pass runs opportunistically instead — see `monitoring.trigger.ts` — and can
 *   additionally be driven by a Vercel Cron job hitting `/internal/monitoring/tick`.
 * - **No `app.listen`.** The platform owns the socket.
 * - **No signal handlers.** The platform sends no SIGTERM we can rely on; connections are
 *   re-established on the next cold start, which is normal and expected.
 */

loadDotenv({ path: [".env.local", ".env"], quiet: true });

type NodeHandler = (request: IncomingMessage, response: ServerResponse) => void;

/**
 * The memoised application.
 *
 * A module-level promise rather than a resolved value, so that concurrent requests arriving
 * during a cold start all await the *same* initialisation instead of each building their own
 * container. This is the difference between one connection attempt and twenty.
 */
let appPromise: Promise<NodeHandler> | null = null;

async function buildApp(): Promise<NodeHandler> {
  const { parseEnv } = await import("../src/config/env.js");
  const { createLogger } = await import("../src/infra/logger.js");
  const { createContainer } = await import("../src/container.js");
  const { createApp } = await import("../src/app.js");
  const { createOperationalRouters } = await import("../src/operational.js");
  const { createMonitoringMiddleware } = await import("./modules/monitoring/monitoring.trigger.js");

  const env = parseEnv();
  const logger = createLogger(env);

  const container = await createContainer({ env, logger });
  const operationalRouters = await createOperationalRouters(container);

  /**
   * Opportunistic monitoring.
   *
   * Passed to the factory rather than mounted afterwards, so it sits ahead of the API router
   * and therefore sees matched routes. Order is load-bearing: middleware registered after a
   * router never runs for a route that router handled.
   *
   * The effect is that ordinary traffic drives the monitor — a faculty member opening their
   * dashboard is enough — with the pass throttled and never delaying the response.
   */
  const monitoringMiddleware = createMonitoringMiddleware(container.deps, logger);

  const app = createApp({
    env,
    logger,
    metrics: container.deps.metrics,
    deps: container.deps,
    passwordHasher: container.passwordHasher,
    operationalRouters,
    preRouteMiddleware: [monitoringMiddleware],
  });

  logger.info({ env: env.NODE_ENV, db: container.deps.mongo.dbName }, "serverless api ready");
  return app as unknown as NodeHandler;
}

export default async function handler(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  appPromise ??= buildApp();

  try {
    const app = await appPromise;
    app(request, response);
  } catch (error) {
    /**
     * A cold-start failure must not be memoised. If the database was momentarily unreachable,
     * keeping the rejected promise would make every subsequent request on this instance fail
     * with the same stale error, long after the database recovered.
     */
    appPromise = null;
    // eslint-disable-next-line no-console -- no logger exists yet at this point
    console.error("serverless api failed to initialise", error);
    response.statusCode = 503;
    response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify({
        error: {
          code: "DEPENDENCY_UNAVAILABLE",
          message: "The service is starting up or a dependency is unreachable. Try again shortly.",
        },
      }),
    );
  }
}
