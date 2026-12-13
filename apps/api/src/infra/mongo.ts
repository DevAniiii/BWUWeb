import mongoose, { type ClientSession, type Connection } from "mongoose";

import type { Env } from "../config/env.js";
import type { Logger } from "./logger.js";

/**
 * MongoDB connection management.
 *
 * Connections are created once per process and shared. Mongoose maintains an
 * internal pool, so opening a connection per request — a pattern that looks
 * harmless in development and destroys the database under load — is never needed.
 *
 * ## Query-operator safety (a decision worth reading)
 *
 * Mongoose offers `sanitizeFilter`, which wraps a filter value in `$eq` so that
 * `{"email": {"$gt": ""}}` supplied by an attacker is treated as a literal string
 * rather than an operator. It is the obvious defence against NoSQL injection, and it
 * was the first thing applied here — until measurement showed it **breaks every
 * legitimate operator**. With the setting enabled at connection level,
 * `{_id: {$in: [...]}}` and `{createdAt: {$gte: ...}}` are themselves wrapped, so every
 * list, filter and range query fails with a cast error. Enabling it would have taken
 * down most of the product while appearing to harden it.
 *
 * The defence actually used is different, and stronger: **no filter object is ever
 * constructed from request input.** Every endpoint declares an explicit Zod schema, its
 * handler reads named fields from the parsed result, and the filter is built
 * server-side from typed scalars (see `infra/http/validate.ts` and the `validateQuery`
 * calls in each router). An attacker cannot introduce an operator because no path
 * exists by which a request value becomes a filter key. Where a user-supplied string is
 * used in a regular expression it is escaped first, and every string that reaches a
 * filter is bounded and validated.
 *
 * Other deliberate settings:
 *
 *  - `strictQuery: true` strips filter keys the schema does not declare, so a typo in a
 *    filter surfaces as a bug rather than a query that silently matches everything.
 *  - `bufferCommands: false` makes operations fail immediately when the database is
 *    unreachable rather than queueing until the driver's buffer timeout elapses. A fast,
 *    honest 503 is better than a request that hangs for ten seconds.
 *  - `autoIndex` is disabled in production. Index creation on a large collection is a
 *    deployment step, not something that should happen during a rolling restart;
 *    `pnpm db:indexes` performs it explicitly.
 */

export interface MongoContext {
  readonly connection: Connection;
  readonly uri: string;
  readonly dbName: string;
  readonly supportsTransactions: boolean;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

export interface MongoConnectOptions {
  readonly env: Env;
  readonly logger: Logger;
  /** Overrides the connection string, used by integration tests. */
  readonly uri?: string;
  readonly dbName?: string;
}

function buildMongooseOptions(env: Env, dbName: string) {
  return {
    dbName,
    maxPoolSize: env.MONGODB_MAX_POOL_SIZE,
    minPoolSize: env.MONGODB_MIN_POOL_SIZE,
    serverSelectionTimeoutMS: env.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
    connectTimeoutMS: env.MONGODB_CONNECT_TIMEOUT_MS,
    socketTimeoutMS: env.MONGODB_SOCKET_TIMEOUT_MS,
    // Fail fast rather than queueing commands while the database is unreachable.
    bufferCommands: false,
    autoIndex: env.NODE_ENV !== "production",
    // Reads from secondaries are disabled: attendance and marks are written and
    // immediately read back, so stale reads would produce confusing results in
    // exactly the workflow the product exists for.
    readPreference: "primary" as const,
    retryWrites: true,
    appName: `${env.SERVICE_NAME}`,
  };
}

export async function connectMongo(options: MongoConnectOptions): Promise<MongoContext> {
  const { env, logger } = options;
  const uri = options.uri ?? env.MONGODB_URI;
  const dbName = options.dbName ?? env.MONGODB_DB_NAME;

  // Global hardening applied before any model is compiled.
  //
  // `sanitizeFilter` is deliberately NOT enabled — see the note above: it wraps
  // legitimate operator objects and breaks `$in`/`$gte` across the entire application.
  // Injection is prevented instead by never constructing a filter from request input.
  mongoose.set("strictQuery", true);
  mongoose.set("runValidators", true);

  mongoose.connection.on("connected", () => logger.info({ dbName }, "mongodb connected"));
  mongoose.connection.on("disconnected", () => logger.warn("mongodb disconnected"));
  mongoose.connection.on("reconnected", () => logger.info("mongodb reconnected"));
  mongoose.connection.on("error", (error: unknown) => {
    logger.error({ err: error }, "mongodb connection error");
  });

  await mongoose.connect(uri, buildMongooseOptions(env, dbName));

  const connection = mongoose.connection;

  // A transaction is only possible on a replica set or sharded cluster. Detecting
  // this once at boot is far better than discovering it when the first enrolment
  // attempts to commit.
  let supportsTransactions = false;
  try {
    const hello = (await connection.db?.admin().command({ hello: 1 })) as
      | { setName?: string; msg?: string }
      | undefined;
    supportsTransactions = Boolean(hello?.setName) || hello?.msg === "isdbgrid";
  } catch (error) {
    logger.warn({ err: error }, "could not determine transaction support; assuming unavailable");
  }

  if (env.MONGODB_TRANSACTIONS && !supportsTransactions) {
    logger.warn(
      "MONGODB_TRANSACTIONS is enabled but the deployment is a standalone server; " +
        "multi-document writes will fall back to ordered, best-effort rollback",
    );
  }

  const context: MongoContext = {
    connection,
    uri: redactUri(uri),
    dbName,
    supportsTransactions: supportsTransactions && env.MONGODB_TRANSACTIONS,
    async ping(): Promise<boolean> {
      try {
        await connection.db?.admin().command({ ping: 1 });
        return true;
      } catch {
        return false;
      }
    },
    async close(): Promise<void> {
      await mongoose.connection.close(false);
    },
  };

  return context;
}

/**
 * Removes credentials from a connection string before it is logged or exposed by a
 * health endpoint. Deployment mistakes here are how database passwords end up in
 * log aggregators.
 */
export function redactUri(uri: string): string {
  return uri.replace(/\/\/[^@/]+@/, "//***:***@");
}

/**
 * Runs `work` inside a transaction when the deployment supports one, and directly
 * otherwise.
 *
 * The fallback is not a silent downgrade: it is logged at warn level and is only
 * reachable in local development against a standalone server. Production runs on a
 * replica set, and the integration suite asserts transactional behaviour.
 */
export async function withTransaction<T>(
  context: MongoContext,
  work: (session: ClientSession | null) => Promise<T>,
  options: { logger?: Logger; label?: string } = {},
): Promise<T> {
  if (!context.supportsTransactions) {
    options.logger?.warn(
      { label: options.label },
      "running without a transaction: deployment does not support multi-document atomicity",
    );
    return work(null);
  }

  const session = await mongoose.startSession();
  try {
    let result: T | undefined;
    await session.withTransaction(
      async () => {
        result = await work(session);
      },
      {
        readConcern: { level: "snapshot" },
        writeConcern: { w: "majority" },
        // A bounded retry handles the transient WriteConflict that occurs when two
        // faculty members submit the same roster concurrently.
        maxCommitTimeMS: 15_000,
      },
    );
    return result as T;
  } finally {
    await session.endSession();
  }
}
