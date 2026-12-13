import mongoose, { type ClientSession, type Connection } from "mongoose";

import type { Env } from "../config/env.js";
import type { Logger } from "./logger.js";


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
    bufferCommands: false,
    autoIndex: env.NODE_ENV !== "production",
    readPreference: "primary" as const,
    retryWrites: true,
    appName: `${env.SERVICE_NAME}`,
  };
}

export async function connectMongo(options: MongoConnectOptions): Promise<MongoContext> {
  const { env, logger } = options;
  const uri = options.uri ?? env.MONGODB_URI;
  const dbName = options.dbName ?? env.MONGODB_DB_NAME;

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

export function redactUri(uri: string): string {
  return uri.replace(/\/\/[^@/]+@/, "//***:***@");
}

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
        maxCommitTimeMS: 15_000,
      },
    );
    return result as T;
  } finally {
    await session.endSession();
  }
}
