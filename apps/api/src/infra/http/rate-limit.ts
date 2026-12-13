import type { Request, Response, NextFunction } from "express";

import type { KeyValueStore } from "../cache/store.js";
import type { Logger } from "../logger.js";
import { sha256Hex } from "../crypto/tokens.js";
import { rateLimited } from "../errors/app-error.js";

/**
 * Distributed rate limiting.
 *
 * Implemented directly on the `KeyValueStore` contract rather than through
 * `express-rate-limit` plus a Redis store adapter. That is a deliberate trade: the
 * middleware we need is a fixed-window counter, which is a dozen lines, and owning
 * it means the degraded behaviour when Redis is unavailable is explicit and
 * testable rather than an implementation detail of a third-party store.
 *
 * ## Degraded behaviour
 *
 * When Redis is unavailable, limits are enforced **per instance** from the
 * in-memory store instead of being skipped. That is deliberately fail-restrictive
 * rather than fail-open: an attacker cannot bypass throttling by knocking over
 * Redis. It is weaker than the distributed limit — N replicas admit N times the
 * traffic — so the condition is logged at warn level and counted in
 * `rateLimitDegradedTotal`, and the readiness probe reports degraded.
 *
 * Sign-in is the one endpoint where a per-instance limit is not sufficient, which
 * is why sign-in *also* requires a working session store: if Redis is down the
 * request fails with 503 before any password is verified.
 */

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  readonly resetAtSeconds: number;
  readonly degraded: boolean;
}

export interface RateLimitRule {
  /** Namespaces the counter; also used as the metric label. */
  readonly name: string;
  readonly windowSeconds: number;
  readonly max: number;
}

export interface RateLimiterMetrics {
  rateLimitDegradedTotal: number;
  rateLimitBlockedTotal: number;
  rateLimitAllowedTotal: number;
}

export interface RateLimiter {
  /** Checks and increments a counter. Never throws. */
  consume(rule: RateLimitRule, identifier: string): Promise<RateLimitResult>;
  middleware(
    rule: RateLimitRule,
    identifier: (req: Request) => string,
  ): (req: Request, res: Response, next: NextFunction) => void;
  metrics(): Readonly<RateLimiterMetrics>;
}

export interface RateLimiterOptions {
  /** Distributed store (Redis). */
  readonly store: KeyValueStore;
  /** Per-instance store used when the distributed store is unavailable. */
  readonly fallback: KeyValueStore;
  readonly prefix: string;
  readonly logger: Logger;
  readonly enabled: boolean;
}

export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const { store, fallback, prefix, logger, enabled } = options;
  const counters: RateLimiterMetrics = {
    rateLimitDegradedTotal: 0,
    rateLimitBlockedTotal: 0,
    rateLimitAllowedTotal: 0,
  };

  const counterKey = (rule: RateLimitRule, identifier: string): string =>
    `{${prefix}:rl}:${rule.name}:${sha256Hex(identifier).slice(0, 32)}`;

  async function consumeOn(
    target: KeyValueStore,
    rule: RateLimitRule,
    identifier: string,
  ): Promise<{ count: number }> {
    const key = counterKey(rule, identifier);
    const count = await target.incr(key);
    if (count === 1) {
      await target.expire(key, rule.windowSeconds);
    } else {
      // Safety net: if the process died between INCR and EXPIRE the key would
      // otherwise never expire and block the identifier permanently.
      const ttl = await target.ttl(key);
      if (ttl < 0) await target.expire(key, rule.windowSeconds);
    }
    return { count };
  }

  async function consume(rule: RateLimitRule, identifier: string): Promise<RateLimitResult> {
    const windowMs = rule.windowSeconds * 1000;
    const resetAtSeconds = Math.ceil((Date.now() + windowMs) / 1000);

    if (!enabled) {
      return { allowed: true, limit: rule.max, remaining: rule.max, resetAtSeconds, degraded: false };
    }

    let count: number;
    let degraded = false;
    try {
      if (!store.available) throw new Error("distributed store unavailable");
      ({ count } = await consumeOn(store, rule, identifier));
    } catch {
      degraded = true;
      counters.rateLimitDegradedTotal += 1;
      logger.warn(
        { rule: rule.name },
        "rate limiting degraded to per-instance counters: Redis unavailable",
      );
      try {
        ({ count } = await consumeOn(fallback, rule, identifier));
      } catch (error) {
        // Both stores failed. Refusing the request is the safe choice for a
        // throttling mechanism whose purpose is to absorb abuse.
        logger.error({ err: error, rule: rule.name }, "rate limit stores unavailable");
        counters.rateLimitBlockedTotal += 1;
        return { allowed: false, limit: rule.max, remaining: 0, resetAtSeconds, degraded: true };
      }
    }

    const allowed = count <= rule.max;
    if (allowed) counters.rateLimitAllowedTotal += 1;
    else counters.rateLimitBlockedTotal += 1;

    return {
      allowed,
      limit: rule.max,
      remaining: Math.max(0, rule.max - count),
      resetAtSeconds,
      degraded,
    };
  }

  return {
    consume,

    middleware(rule, identifier) {
      return (req, res, next) => {
        void (async () => {
          try {
            const result = await consume(rule, identifier(req));
            // IETF draft rate-limit fields, which clients and proxies understand.
            res.setHeader("RateLimit-Limit", String(result.limit));
            res.setHeader("RateLimit-Remaining", String(result.remaining));
            res.setHeader("RateLimit-Reset", String(result.resetAtSeconds));
            if (result.degraded) res.setHeader("X-RateLimit-Degraded", "per-instance");
            if (!result.allowed) {
              const retryAfter = Math.max(1, result.resetAtSeconds - Math.floor(Date.now() / 1000));
              res.setHeader("Retry-After", String(retryAfter));
              next(rateLimited(retryAfter));
              return;
            }
            next();
          } catch (error) {
            // A limiter must never be the reason a legitimate request fails.
            logger.error({ err: error, rule: rule.name }, "rate limiter failed unexpectedly");
            next();
          }
        })();
      };
    },

    metrics() {
      return { ...counters };
    },
  };
}

/**
 * Builds the key for a specific limiter.
 *
 * `req.ip` is only trustworthy when Express's `trust proxy` setting matches the
 * deployment; that is configured from `TRUST_PROXY` and documented in the
 * deployment guide, because a mis-set value lets a client spoof its address and
 * bypass throttling entirely.
 */
export const byIp = (req: Request): string => req.ip ?? req.socket.remoteAddress ?? "unknown";

export const byAccountAndIp = (req: Request): string => {
  const body = req.body as { identifier?: unknown; email?: unknown } | undefined;
  const raw =
    typeof body?.identifier === "string"
      ? body.identifier
      : typeof body?.email === "string"
        ? body.email
        : "";
  const account = raw.trim().toLowerCase();
  return `${byIp(req)}|${account}`;
};

export const byAuthenticatedUser = (req: Request): string => {
  const userId = (req as Request & { auth?: { userId?: string } }).auth?.userId;
  return userId ?? byIp(req);
};
