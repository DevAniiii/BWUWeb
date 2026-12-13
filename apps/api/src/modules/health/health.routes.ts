import { Router } from "express";

import type { Deps } from "../module-deps.js";

/**
 * Liveness and readiness.
 *
 * The two probes answer different questions and must not be conflated — conflating
 * them is a common and serious operational mistake.
 *
 * ## `GET /health` — liveness
 *
 * "Is this process alive and not wedged?" It deliberately touches **no** dependency.
 * A liveness probe that fails when the database is unreachable causes the orchestrator
 * to restart every replica, which cannot possibly fix a database outage and turns a
 * degraded service into a hard outage. The only failure mode this probe reports is
 * the process itself being unable to answer, which is exactly what a restart can fix.
 *
 * ## `GET /health/ready` — readiness
 *
 * "Should traffic be routed here right now?" It checks the dependencies the request
 * path actually needs, and reports **503 when a required one is down** so the load
 * balancer removes the instance instead of sending it requests it will fail.
 *
 * - MongoDB is always required: it is the system of record.
 * - Redis is required when `REDIS_REQUIRED` is set (mandatory in production, enforced
 *   by the configuration refinement). Sessions live there, and the application fails
 *   closed rather than treating an unauthenticated caller as anonymous — so an
 *   instance with no Redis genuinely cannot serve authenticated traffic and must not
 *   be sent any.
 *
 * Both probes enforce a short internal deadline. A probe that can hang is worse than
 * one that fails: the orchestrator waits, the rollout stalls, and the cause is a
 * dependency that a timeout would have surfaced immediately.
 */

const PROBE_TIMEOUT_MS = 2_000;

/**
 * Races a check against a deadline so a dependency that accepts connections but never
 * answers cannot hold the probe open.
 */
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
    // No dependency is consulted. See the note above on why that is deliberate.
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

        // The gauges are only refreshed from a probe, never on the request path, so a
        // busy instance pays this cost once per probe rather than once per request.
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
          // Stated explicitly so an operator reading the probe does not have to infer
          // what "degraded" means for this deployment.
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
