import { Router } from "express";

import type { Deps } from "../module-deps.js";


const PROBE_TIMEOUT_MS = 2_000;

async function withDeadline(
  check: Promise<boolean>,
  label: string,
): Promise<{ ok: boolean; error?: string }> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const ok = await Promise.race([
      check,
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), PROBE_TIMEOUT_MS);
      }),
    ]);
    return ok ? { ok: true } : { ok: false, error: `${label} did not respond within ${PROBE_TIMEOUT_MS}ms` };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createHealthRouter(deps: Deps): Router {
  const router = Router();
  const startedAt = Date.now();

  router.get("/health", (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.status(200).json({
      status: "ok",
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      instance: deps.env.INSTANCE_ID ?? `${process.pid}`,
      service: deps.env.SERVICE_NAME,
    });
  });

  router.get("/health/ready", (_request, response, next) => {
    void (async () => {
      try {
        const [mongo, redis] = await Promise.all([
          withDeadline(deps.mongo.ping(), "MongoDB"),
          withDeadline(deps.sessions.isAvailable(), "Redis"),
        ]);

        deps.metrics.setMongoUp(mongo.ok);
        deps.metrics.setRedisUp(redis.ok);

        const redisRequired = deps.env.REDIS_REQUIRED;
        const ready = mongo.ok && (redis.ok || !redisRequired);

        response.setHeader("Cache-Control", "no-store");
        response.status(ready ? 200 : 503).json({
          status: ready ? (redis.ok ? "ready" : "degraded") : "unavailable",
          checks: {
            mongo: { required: true, ok: mongo.ok, ...(mongo.error ? { error: mongo.error } : {}) },
            redis: {
              required: redisRequired,
              ok: redis.ok,
              ...(redis.error ? { error: redis.error } : {}),
            },
          },
          behaviour: redis.ok
            ? "normal"
            : redisRequired
              ? "authentication and rate limiting are unavailable; the instance is not routable"
              : "cached reads fall back to MongoDB and rate limiting is per-instance",
          instance: deps.env.INSTANCE_ID ?? `${process.pid}`,
          service: deps.env.SERVICE_NAME,
          uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        });
      } catch (error) {
        next(error);
      }
    })();
  });

  return router;
}
