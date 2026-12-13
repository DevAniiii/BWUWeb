import { createPasswordHasher, type PasswordHasher } from "./infra/crypto/password.js";
import { CacheService } from "./infra/cache/cache.js";
import { MemoryStore } from "./infra/cache/memory-store.js";
import type { KeyValueStore } from "./infra/cache/store.js";
import { RedisStore } from "./infra/cache/redis-store.js";
import { createMetrics, type Metrics } from "./infra/metrics.js";
import { connectMongo, type MongoContext } from "./infra/mongo.js";
import { connectRedis, type RedisContext } from "./infra/redis/client.js";
import { createRateLimiter } from "./infra/http/rate-limit.js";
import { createIdempotencyMiddleware } from "./infra/http/idempotency.js";
import {
  MemorySessionStore,
  RedisSessionStore,
  type SessionStore,
} from "./infra/session/session-store.js";
import type { Env } from "./config/env.js";
import type { Logger } from "./infra/logger.js";

import { createAuditService, type AuditService } from "./modules/audit/audit.service.js";
import { createSettingsService, type SettingsService } from "./modules/settings/settings.service.js";
import { createSessionMiddleware } from "./modules/auth/session.middleware.js";
import { createAuthorizationMiddleware } from "./modules/auth/authorization.middleware.js";
import { createCsrfMiddleware } from "./modules/auth/csrf.middleware.js";
import type { ModuleDeps } from "./modules/module-deps.js";

/**
 * The composition root.
 *
 * Everything is constructed once, here, in dependency order, and handed to the
 * module routers as a frozen `ModuleDeps`. Modules never construct their own
 * connections, never import each other's services at module scope, and never reach
 * for `process.env`. That is what makes a module unit-testable with plain stubs and
 * what keeps the dependency graph acyclic and inspectable in one file.
 *
 * ## Startup order and why it matters
 *
 * 1. MongoDB first — it is the system of record. If it is unreachable the process
 *    must fail to start rather than accept traffic it cannot serve.
 * 2. Redis second, and its absence is a *policy* decision rather than a crash:
 *    `REDIS_REQUIRED=true` (mandatory in production, enforced by config validation)
 *    fails startup, because sessions and distributed rate limiting live there.
 *    In development the API starts degraded — cached reads fall back to MongoDB,
 *    rate limiting becomes per-instance, and authentication fails closed with 503
 *    rather than silently treating callers as anonymous.
 * 3. Services, then middlewares, then routers.
 */

export interface Container {
  readonly deps: ModuleDeps;
  readonly passwordHasher: PasswordHasher;
  /** Closes every connection in reverse order of acquisition. */
  shutdown(): Promise<void>;
}

export interface ContainerOptions {
  readonly env: Env;
  readonly logger: Logger;
  /** Overrides for integration tests: a `mongodb-memory-server` URI, a stub store. */
  readonly overrides?: {
    readonly mongo?: MongoContext;
    readonly redisStore?: KeyValueStore;
    readonly sessionStore?: SessionStore;
    readonly metrics?: Metrics;
    readonly passwordHasher?: PasswordHasher;
  };
}

export async function createContainer(options: ContainerOptions): Promise<Container> {
  const { env, logger } = options;
  const overrides = options.overrides ?? {};

  // ————————————————————————————— data stores —————————————————————————————

  const mongo = overrides.mongo ?? (await connectMongo({ env, logger }));

  let redisContext: RedisContext | null = null;
  let store: KeyValueStore;
  let cacheDegradedReason: string | null = null;

  if (overrides.redisStore) {
    store = overrides.redisStore;
  } else {
    try {
      redisContext = await connectRedis({ env, logger });
      store = new RedisStore(redisContext.client, env.REDIS_COMMAND_TIMEOUT_MS);
    } catch (error) {
      if (env.REDIS_REQUIRED) {
        await mongo.close();
        throw error;
      }
      /**
       * Development-only fallback. An in-process store cannot serve sessions
       * correctly across replicas, so this path is never taken in production —
       * `REDIS_REQUIRED` is forced true there by the configuration refinement. It
       * exists so a developer can start the API before Redis is up, and it is logged
       * loudly because the consequences (per-instance rate limits, no shared
       * sessions) are not obvious from the outside.
       */
      cacheDegradedReason = error instanceof Error ? error.message : String(error);
      logger.warn(
        { err: error },
        "Redis unavailable: starting with an in-process store. Sessions will not be shared " +
          "between processes and rate limiting is per-instance. Set REDIS_REQUIRED=true to " +
          "refuse startup instead.",
      );
      store = new MemoryStore();
    }
  }

  const sessions: SessionStore =
    overrides.sessionStore ??
    (redisContext
      ? new RedisSessionStore(store, env.REDIS_KEY_PREFIX, logger)
      : new MemorySessionStore());

  // ————————————————————————————— infrastructure —————————————————————————————

  const metrics = overrides.metrics ?? createMetrics({ serviceName: env.SERVICE_NAME });
  const passwordHasher = overrides.passwordHasher ?? createPasswordHasher(env);

  const cache = new CacheService({
    store,
    prefix: `${env.REDIS_KEY_PREFIX}:${env.MONGODB_DB_NAME}`,
    enabled: env.CACHE_ENABLED,
    ttlJitterRatio: env.CACHE_TTL_JITTER_RATIO,
    logger,
  });

  /**
   * The fallback store for rate limiting is always in-process. When the distributed
   * store answers, it is never touched. When it does not, the limiter degrades to
   * per-instance counters instead of switching off — a deliberate choice to fail
   * restrictive rather than open, because an attacker must not be able to disable
   * throttling by knocking over Redis.
   */
  const rateLimiter = createRateLimiter({
    store,
    fallback: new MemoryStore(),
    prefix: `${env.REDIS_KEY_PREFIX}:${env.MONGODB_DB_NAME}`,
    logger,
    enabled: env.RATE_LIMIT_ENABLED,
  });

  const audit: AuditService = createAuditService({ logger });

  /**
   * Settings invalidation is routed through the cache so that a policy change
   * discards every cached payload whose contents depend on it. The callback is a
   * plain function rather than the cache object itself, which keeps the settings
   * service free of a dependency on the cache implementation.
   */
  const settings: SettingsService = createSettingsService({
    invalidate: (plan) => {
      void cache.invalidate(plan);
    },
  });

  // ————————————————————————————— middlewares —————————————————————————————

  const { authenticate, optionalAuth } = createSessionMiddleware({
    env,
    logger,
    sessions,
    settings,
  });
  const authorization = createAuthorizationMiddleware();
  const requireCsrf = createCsrfMiddleware(env);
  const idempotency = createIdempotencyMiddleware({
    store,
    prefix: `${env.REDIS_KEY_PREFIX}:${env.MONGODB_DB_NAME}`,
    logger,
    ttlSeconds: 86_400,
  });

  const deps: ModuleDeps = {
    env,
    logger,
    mongo,
    cache,
    metrics,
    audit,
    settings,
    rateLimiter,
    sessions,
    authenticate,
    optionalAuth,
    requirePermission: authorization.requirePermission,
    requireAnyPermission: authorization.requireAnyPermission,
    requireRole: authorization.requireRole,
    requireCsrf,
    idempotency,
  };

  if (cacheDegradedReason) {
    logger.warn({ reason: cacheDegradedReason }, "cache and session store are in-process");
  }

  return {
    deps,
    passwordHasher,
    async shutdown() {
      /**
       * Connections are closed in reverse order of acquisition, and the shared cache
       * is deliberately **not** purged.
       *
       * Purging on shutdown looks tidy and is actively harmful: during a rolling
       * deploy every replica would empty its share of the cache within seconds, and
       * the database would receive the full uncached read load at exactly the moment
       * the fleet has the least spare capacity. Cached entries are versioned, so a
       * deploy does not make them incorrect, and they expire on their own TTL.
       */
      if (redisContext) await redisContext.close();
      await mongo.close();
    },
  };
}
