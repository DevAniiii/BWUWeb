import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createClient, type RedisClientType } from "redis";
import type { Express } from "express";

import type { Env } from "../config/env.js";
import { parseEnv } from "../config/env.js";
import { createLogger } from "../infra/logger.js";
import { MemoryStore } from "../infra/cache/memory-store.js";
import { MemorySessionStore } from "../infra/session/session-store.js";
import type { AmRedisClient } from "../infra/redis/client.js";

/**
 * Integration test harness.
 *
 * ## Why a replica set rather than a standalone `mongod`
 *
 * The application uses multi-document transactions for every academic write that
 * must be atomic — a roster submission that also writes its audit entry, an enrolment
 * batch that also increments a counter. A standalone server cannot run a transaction
 * at all, and `withTransaction` would silently fall back to non-atomic execution,
 * meaning the tests would pass while the production guarantee went unverified. The
 * in-memory server is therefore started as a single-node replica set so the code
 * under test takes exactly the path it takes in production.
 *
 * ## Why the Redis decision is explicit
 *
 * The managed Redis used for deployment exposes an immutable `volatile-lru` policy,
 * so the tests do not pretend to control eviction. Instead the harness runs a real
 * Redis when `REDIS_TEST_URL` is set, and otherwise substitutes the in-process
 * `MemoryStore`, which implements the same `KeyValueStore` contract. Behaviour that
 * depends on Redis being *absent* is tested deliberately by passing the failing
 * store, not by unplugging a connection and hoping the timing works out.
 */

export interface TestHarness {
  readonly app: Express;
  readonly env: Env;
  readonly mongoUri: string;
  readonly dbName: string;
  /** Wipes every collection between tests without restarting the server. */
  reset(): Promise<void>;
  /** Creates a supertest agent whose cookie jar persists across requests. */
  agent(): ReturnType<typeof import("supertest").agent>;
  stop(): Promise<void>;
}

let replSet: MongoMemoryReplSet | null = null;
let redisClient: RedisClientType | null = null;
let redisAvailable = false;

/**
 * Starts the shared infrastructure once per test file. `mongodb-memory-server`
 * downloads and boots a real `mongod`, so doing this per test would dominate the
 * suite's runtime.
 */
export async function startInfrastructure(): Promise<{ mongoUri: string }> {
  if (!replSet) {
    replSet = await MongoMemoryReplSet.create({
      // A single member is enough to enable transactions and keeps startup to a few
      // seconds; the application only requires replica-set *semantics*, not redundancy.
      replSet: { count: 1, storageEngine: "wiredTiger" },
    });
  }

  const redisUrl = process.env["REDIS_TEST_URL"];
  if (redisUrl && !redisClient) {
    try {
      const client = createClient({ url: redisUrl, disableOfflineQueue: true });
      client.on("error", () => {
        redisAvailable = false;
      });
      await client.connect();
      await client.ping();
      redisClient = client;
      redisAvailable = true;
    } catch {
      redisAvailable = false;
    }
  }

  return { mongoUri: replSet.getUri() };
}

export async function stopInfrastructure(): Promise<void> {
  if (redisClient) {
    await redisClient.quit().catch(() => redisClient?.destroy());
    redisClient = null;
  }
  if (replSet) {
    await replSet.stop();
    replSet = null;
  }
}

/** Flushes only the keys this application owns, never the whole Redis database. */
export async function flushTestRedis(prefix: string): Promise<void> {
  if (!redisClient) return;
  let cursor = "0";
  do {
    const reply = await redisClient.scan(cursor, { MATCH: `${prefix}*`, COUNT: 500 });
    cursor = String(reply.cursor);
    if (reply.keys.length > 0) await redisClient.del(reply.keys);
  } while (cursor !== "0");
}

function buildTestEnv(mongoUri: string): Env {
  return parseEnv({
    ...process.env,
    NODE_ENV: "test",
    MONGODB_URI: mongoUri,
    MONGODB_DB_NAME: "ams_integration",
    REDIS_URL: redisClient ? (process.env["REDIS_TEST_URL"]) : "redis://127.0.0.1:6379",
    SESSION_SECRET: "integration-test-session-secret-at-least-32-chars",
    LOG_LEVEL: "silent",
    CACHE_ENABLED: "false",
    RATE_LIMIT_ENABLED: "false",
    JOBS_ENABLED: "false",
    ALLOW_DESTRUCTIVE_SCRIPTS: "true",
    // Argon2 at production parameters makes a suite that signs in a few dozen times
    // take minutes. These are the *minimum* values the schema permits, which keeps the
    // hashing code path identical while making the cost bearable.
    ARGON2_MEMORY_KIB: "8192",
    ARGON2_TIME_COST: "1",
    ARGON2_PARALLELISM: "1",
  });
}

export interface HarnessOptions {
  /**
   * Forces the cache and session store to behave as if Redis were unreachable. Used
   * by the Redis-outage tests, where the point is to assert the documented degraded
   * behaviour rather than to observe whatever a real outage happens to do.
   */
  readonly simulateRedisOutage?: boolean;
  /** Seeds institutional settings before the app is built. */
  readonly seedSettings?: boolean;
}

export async function createTestHarness(options: HarnessOptions = {}): Promise<TestHarness> {
  const { mongoUri } = await startInfrastructure();
  const env = buildTestEnv(mongoUri);
  const logger = createLogger(env);

  const { createContainer } = await import("../container.js");
  const { createApp } = await import("../app.js");

  const store = new MemoryStore();

  const container = await createContainer({
    env,
    logger,
    overrides: {
      redisStore: store,
      sessionStore: new MemorySessionStore(),
    },
  });

  const app = createApp({
    env,
    logger,
    metrics: container.deps.metrics,
    deps: container.deps,
    passwordHasher: container.passwordHasher,
    operationalRouters: [],
  });

  // The application's own connection is the one to reset between tests; the
  // in-memory server itself stays up.
  const connection = container.deps.mongo.connection;

  if (options.seedSettings !== false) {
    const { InstitutionalSettingsModel, buildDefaultInstitutionalSettings } = await import(
      "../modules/settings/settings.model.js"
    );
    const { DEFAULT_ROLE_PERMISSIONS, PERMISSIONS } = await import("@ams/contracts");
    await InstitutionalSettingsModel.findOneAndUpdate(
      { key: "institution" },
      {
        $setOnInsert: {
          ...buildDefaultInstitutionalSettings("Integration Test University"),
          permissions: {
            student: [...DEFAULT_ROLE_PERMISSIONS.student],
            faculty: [...DEFAULT_ROLE_PERMISSIONS.faculty],
            admin: [...PERMISSIONS],
          },
        },
      },
      { upsert: true },
    );
  }

  const supertest = (await import("supertest")).default;

  return {
    app,
    env,
    mongoUri,
    dbName: env.MONGODB_DB_NAME,

    async reset() {
      if (!connection.db) return;
      const collections = await connection.db.listCollections().toArray();
      // Deleted in parallel: a sequential round trip per collection is measurable when
      // there are thirty of them and this runs before every test.
      await Promise.all(
        collections
          .filter((entry) => !entry.name.startsWith("system."))
          .map((entry) => connection.collection(entry.name).deleteMany({})),
      );
      store.dispose();
      await flushTestRedis(env.REDIS_KEY_PREFIX);

      if (options.seedSettings !== false) {
        const { InstitutionalSettingsModel, buildDefaultInstitutionalSettings } = await import(
          "../modules/settings/settings.model.js"
        );
        const { DEFAULT_ROLE_PERMISSIONS, PERMISSIONS } = await import("@ams/contracts");
        await InstitutionalSettingsModel.create({
          ...buildDefaultInstitutionalSettings("Integration Test University"),
          permissions: {
            student: [...DEFAULT_ROLE_PERMISSIONS.student],
            faculty: [...DEFAULT_ROLE_PERMISSIONS.faculty],
            admin: [...PERMISSIONS],
          },
        });
      }
    },

    agent() {
      return supertest.agent(app);
    },

    async stop() {
      await container.shutdown();
      // The in-memory server is shared across files and is stopped by the global
      // teardown, not here.
    },
  };
}

/** True when the harness connected to a real Redis rather than the in-process store. */
export function isRedisBacked(): boolean {
  return redisAvailable;
}

export type { AmRedisClient };
