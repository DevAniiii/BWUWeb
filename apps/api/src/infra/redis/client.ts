import { createClient, type RedisClientType } from "redis";

import { resolveRedisUrl, type Env } from "../../config/env.js";
import type { Logger } from "../logger.js";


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
      /**
       * Reconnection is unbounded, with the delay capped.
       *
       * ## Why giving up is the wrong behaviour here
       *
       * An earlier version returned an `Error` once `REDIS_MAX_RECONNECT_ATTEMPTS` was
       * exceeded. In the `redis` client, returning an error from this strategy **terminates
       * reconnection for the lifetime of the process** — so a Redis instance that went away
       * for a few minutes left the API permanently unable to create sessions. Sign-in kept
       * failing with `DEPENDENCY_UNAVAILABLE` until somebody restarted the service, even
       * though Redis had been healthy again for hours.
       *
       * That is the worst possible failure shape: a transient outage becomes a permanent one,
       * and the symptom (login broken) points nowhere near the cause (a client that stopped
       * trying). Managed Redis instances are routinely recycled, so this is not an edge case.
       *
       * Retrying forever with a capped delay is the correct policy for a session store: the
       * cost of retrying while Redis is down is one connection attempt every 30 seconds, and
       * the benefit is that recovery is automatic. `connected` is read from `client.isReady`,
       * so every caller sees the real current state rather than a latched flag.
       */
      reconnectStrategy: (retries) => {
        const base = Math.min(2 ** retries * 50, 30_000);
        const delay = base + Math.floor(Math.random() * 250);
        // Log the first few attempts loudly, then settle into a periodic reminder, so a
        // long outage does not fill the log with the same line.
        if (retries <= env.REDIS_MAX_RECONNECT_ATTEMPTS) {
          logger.warn({ attempt: retries, delayMs: delay }, "redis reconnect scheduled");
        } else if (retries % 20 === 0) {
          logger.error(
            { attempts: retries, delayMs: delay },
            "redis still unreachable; sessions and cache remain unavailable, still retrying",
          );
        }
        return delay;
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
        client.destroy();
      }
    },
  };

  return context;
}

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
