import { createClient, type RedisClientType } from "redis";

import { resolveRedisUrl, type Env } from "../../config/env.js";
import type { Logger } from "../logger.js";

/**
 * Redis connection.
 *
 * Redis is used for three workloads with genuinely different requirements:
 * security-critical sessions, evictable read-through caches, and short-lived
 * coordination keys (rate limits, idempotency, locks). They share one connection
 * here because they share one eviction policy; see
 * docs/adr/0006-redis-responsibilities.md for the reasoning and the point at which
 * they must be split onto separate instances.
 *
 * Failure behaviour is the important part of this file:
 *
 *  - `disableOfflineQueue` makes commands reject immediately while disconnected
 *    instead of accumulating in memory. Combined with a bounded reconnect
 *    strategy this prevents the retry storm that turns a Redis restart into an
 *    API outage.
 *  - Reconnection attempts are capped, after which the client stops trying. A
 *    permanently absent Redis should be visible as a degraded health check rather
 *    than an infinite loop of connection errors.
 *  - Every command is wrapped with a hard timeout by the caller, so a Redis that
 *    accepts connections but stops responding cannot stall API requests.
 */

export type AmRedisClient = RedisClientType;

export interface RedisContext {
  readonly client: AmRedisClient;
  readonly url: string;
  readonly connected: boolean;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

export function redactRedisUrl(url: string): string {
  return url.replace(/\/\/[^@/]*@/, "//***:***@");
}

export async function connectRedis(options: {
  env: Env;
  logger: Logger;
  /** Overrides the URL, used by integration tests. */
  url?: string;
}): Promise<RedisContext> {
  const { env, logger } = options;
  const url = options.url ?? resolveRedisUrl(env);

  const client: AmRedisClient = createClient({
    url,
    disableOfflineQueue: true,
    commandsQueueMaxLength: 1_000,
    socket: {
      connectTimeout: env.REDIS_CONNECT_TIMEOUT_MS,
      keepAlive: true,
      reconnectStrategy: (retries) => {
        if (retries > env.REDIS_MAX_RECONNECT_ATTEMPTS) {
          logger.error(
            { attempts: retries },
            "redis reconnect attempts exhausted; cache and sessions are unavailable",
          );
          // Returning an Error stops the reconnect loop.
          return new Error("redis reconnect attempts exhausted");
        }
        // Exponential backoff capped at three seconds, with jitter so replicas do
        // not reconnect in lockstep.
        const base = Math.min(2 ** retries * 50, 3_000);
        return base + Math.floor(Math.random() * 100);
      },
    },
  });

  client.on("error", (error: Error) => {
    logger.warn({ err: error }, "redis client error");
  });
  client.on("ready", () => logger.info("redis ready"));
  client.on("end", () => logger.warn("redis connection closed"));

  await client.connect();

  const context: RedisContext = {
    client,
    url: redactRedisUrl(url),
    get connected(): boolean {
      return client.isReady;
    },
    async ping(): Promise<boolean> {
      try {
        await client.ping();
        return true;
      } catch {
        return false;
      }
    },
    async close(): Promise<void> {
      try {
        await client.quit();
      } catch {
        // A quit on an already-broken socket throws; the connection is gone either
        // way, which is what the caller wanted.
        client.destroy();
      }
    },
  };

  return context;
}

/**
 * Rejects a promise that does not settle within `ms`.
 *
 * node-redis does not expose a portable per-command timeout across the versions we
 * support, and a cache lookup must never be able to stall a request. The
 * underlying command is abandoned rather than cancelled; for read-only cache and
 * rate-limit operations that is harmless, and for writes the database remains the
 * source of truth.
 */
export async function withTimeout<T>(
  operation: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
