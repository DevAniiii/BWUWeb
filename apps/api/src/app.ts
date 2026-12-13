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


export interface AppDependencies {
  readonly env: Env;
  readonly logger: Logger;
  readonly metrics: Metrics;
  readonly deps: ModuleDeps;
  readonly passwordHasher: PasswordHasher;
  readonly operationalRouters?: Array<{ path: string; router: express.Router }>;
  /**
   * Middleware installed before the API router.
   *
   * Used by the serverless entry to install the opportunistic attendance-monitoring trigger.
   * It must precede the router: Express only runs middleware that a preceding handler passes
   * on to, and a route handler that writes a response never calls `next()`.
   */
  readonly preRouteMiddleware?: readonly express.RequestHandler[];
}

export function createApp(dependencies: AppDependencies): Express {
  const { env, logger, metrics, deps, passwordHasher } = dependencies;
  const app = express();

  applySecurityMiddleware(app, { env, logger });

  app.use(requestIdMiddleware());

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

  /**
   * Platform-specific middleware, mounted before the routes.
   *
   * Order matters here: Express only runs middleware that a preceding handler passes on to.
   * A route handler that writes a response and returns does not call `next()`, so anything
   * registered after the router would never run for any matched route. The serverless
   * monitoring trigger therefore has to be installed *before* the router to observe traffic
   * at all.
   */
  for (const middleware of dependencies.preRouteMiddleware ?? []) {
    app.use(middleware);
  }

  app.use(env.API_BASE_PATH, createApiRouter({ deps, passwordHasher }));

  const metricsHandler: express.RequestHandler = (_request, response, next) => {
    void (async () => {
      try {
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
