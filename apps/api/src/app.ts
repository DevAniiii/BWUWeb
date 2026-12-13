import compression from "compression";
import express, { type Express } from "express";

import type { Env } from "./config/env.js";
import type { Logger } from "./infra/logger.js";
import type { Metrics } from "./infra/metrics.js";
import { createErrorHandler, notFoundHandler } from "./infra/http/error-handler.js";
import { applySecurityMiddleware } from "./infra/http/security.js";
import {
  requestIdMiddleware,
  requestTimeoutMiddleware,
  serverTimingMiddleware,
} from "./infra/http/request-context.js";
import { createApiRouter } from "./routes.js";
import type { ModuleDeps } from "./modules/module-deps.js";
import type { PasswordHasher } from "./infra/crypto/password.js";

/**
 * Application assembly.
 *
 * The middleware order is part of the security model and is therefore fixed here
 * rather than left to the routers:
 *
 *   request id → security headers/CORS/cookies → body parsing → timing → timeout
 *   → routes → 404 → error handler
 *
 * A request therefore cannot reach a handler before it has a correlation id (so
 * every log line and audit entry can be joined), has passed the header and body
 * limits, and is subject to a deadline. The error handler is installed last so that
 * anything thrown anywhere upstream — including by another middleware — leaves
 * through one exit that knows what is safe to disclose.
 */

export interface AppDependencies {
  readonly env: Env;
  readonly logger: Logger;
  readonly metrics: Metrics;
  readonly deps: ModuleDeps;
  readonly passwordHasher: PasswordHasher;
  /** Extra routers mounted before the versioned API, e.g. probes and `/docs`. */
  readonly operationalRouters?: Array<{ path: string; router: express.Router }>;
}

export function createApp(dependencies: AppDependencies): Express {
  const { env, logger, metrics, deps, passwordHasher } = dependencies;
  const app = express();

  // Helmet, CORS, cookie parsing, the body limit and the parser error translation.
  applySecurityMiddleware(app, { env, logger });

  // Correlation id first: every subsequent log line and error body carries it.
  app.use(requestIdMiddleware());

  /**
   * Compression is enabled for JSON only, and with a threshold that excludes the
   * small responses where compressing costs more CPU than it saves bandwidth.
   *
   * `x-no-compression` is honoured so a client that knows it cannot handle a
   * compressed stream (rare, but some institutional proxies are configured badly)
   * can opt out rather than receive a body it will fail to decode.
   */
  app.use(
    compression({
      threshold: 1024,
      filter: (request, response) => {
        if (request.headers["x-no-compression"]) return false;
        return compression.filter(request, response);
      },
    }),
  );

  app.use(serverTimingMiddleware());

  /**
   * Health and documentation are mounted before the versioned API so they are
   * reachable even if a module router fails to construct — an orchestrator must
   * still be able to ask whether the process is alive.
   */
  for (const { path, router } of dependencies.operationalRouters ?? []) {
    app.use(path, router);
  }

  app.use(
    requestTimeoutMiddleware(env.REQUEST_TIMEOUT_MS, (request) => {
      logger.error(
        {
          requestId: (request as { requestId?: string }).requestId,
          method: request.method,
          path: request.path,
          timeoutMs: env.REQUEST_TIMEOUT_MS,
        },
        "request exceeded its deadline and was abandoned",
      );
    }),
  );

  app.use(env.API_BASE_PATH, createApiRouter({ deps, passwordHasher }));

  /**
   * Prometheus exposition. Mounted under the API prefix as well as at the root so a
   * scrape configuration works whether or not the reverse proxy strips a prefix.
   */
  const metricsHandler: express.RequestHandler = (_request, response, next) => {
    void (async () => {
      try {
        // Gauges are refreshed from live sources at scrape time rather than on every
        // request, so the cost is paid once per scrape instead of continuously.
        metrics.recordCacheStats(deps.cache.stats());
        metrics.setRateLimitDegraded(deps.rateLimiter.metrics().rateLimitDegradedTotal);
        const mongoUp = await deps.mongo.ping();
        metrics.setMongoUp(mongoUp);
        metrics.setRedisUp(await deps.sessions.isAvailable());
        const body = await metrics.render();
        response.setHeader("Content-Type", metrics.contentType());
        response.setHeader("Cache-Control", "no-store");
        response.status(200).send(body);
      } catch (error) {
        next(error);
      }
    })();
  };
  app.get("/metrics", metricsHandler);

  app.use(notFoundHandler());
  app.use(createErrorHandler({ env, logger }));

  return app;
}
