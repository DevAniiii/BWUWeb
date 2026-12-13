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


export interface Container {
  readonly deps: ModuleDeps;
  readonly passwordHasher: PasswordHasher;
  shutdown(): Promise<void>;
}

export interface ContainerOptions {
  readonly env: Env;
  readonly logger: Logger;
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


  const metrics = overrides.metrics ?? createMetrics({ serviceName: env.SERVICE_NAME });
  const passwordHasher = overrides.passwordHasher ?? createPasswordHasher(env);

  const cache = new CacheService({
    store,
    prefix: `${env.REDIS_KEY_PREFIX}:${env.MONGODB_DB_NAME}`,
    enabled: env.CACHE_ENABLED,
    ttlJitterRatio: env.CACHE_TTL_JITTER_RATIO,
    logger,
  });

  const rateLimiter = createRateLimiter({
    store,
    fallback: new MemoryStore(),
    prefix: `${env.REDIS_KEY_PREFIX}:${env.MONGODB_DB_NAME}`,
    logger,
    enabled: env.RATE_LIMIT_ENABLED,
  });

  const audit: AuditService = createAuditService({ logger });

  const settings: SettingsService = createSettingsService({
    invalidate: (plan) => {
      void cache.invalidate(plan);
    },
  });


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
      if (redisContext) await redisContext.close();
      await mongo.close();
    },
  };
}
