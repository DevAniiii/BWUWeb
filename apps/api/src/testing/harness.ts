import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createClient, type RedisClientType } from "redis";
import type { Express } from "express";

import type { Env } from "../config/env.js";
import { parseEnv } from "../config/env.js";
import { createLogger } from "../infra/logger.js";
import { MemoryStore } from "../infra/cache/memory-store.js";
import { MemorySessionStore } from "../infra/session/session-store.js";
import type { AmRedisClient } from "../infra/redis/client.js";


export interface TestHarness {
  readonly app: Express;
  readonly env: Env;
  readonly mongoUri: string;
  readonly dbName: string;
  reset(): Promise<void>;
  agent(): ReturnType<typeof import("supertest").agent>;
  stop(): Promise<void>;
}

let replSet: MongoMemoryReplSet | null = null;
let redisClient: RedisClientType | null = null;
let redisAvailable = false;

export async function startInfrastructure(): Promise<{ mongoUri: string }> {
  if (!replSet) {
    replSet = await MongoMemoryReplSet.create({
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
    ARGON2_MEMORY_KIB: "8192",
    ARGON2_TIME_COST: "1",
    ARGON2_PARALLELISM: "1",
  });
}

export interface HarnessOptions {
  readonly simulateRedisOutage?: boolean;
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
    },
  };
}

export function isRedisBacked(): boolean {
  return redisAvailable;
}

export type { AmRedisClient };
