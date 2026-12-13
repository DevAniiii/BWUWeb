import { config as loadDotenv } from "dotenv";

/**
 * Process entry point.
 *
 * Responsibilities, in order, and nothing else:
 *
 * 1. Load environment files (before anything reads configuration).
 * 2. Parse and validate the environment, failing loudly and completely when it is
 *    wrong — a misconfigured deployment must not start and then fail on the first
 *    request that happens to need a missing value.
 * 3. Build the container and the HTTP server.
 * 4. Install signal handlers for graceful shutdown.
 * 5. Catch anything that escapes so the failure is logged in the same structured
 *    format as every other line, rather than as a bare stack trace on stderr.
 */

loadDotenv({ path: [".env.local", ".env"], quiet: true });

const { parseEnv, ConfigurationError } = await import("./config/env.js");

/** Explicitly typed: the value is produced before the type is imported, and an
 *  implicit `any` here would silently disable checking for the whole entry point. */
let env: import("./config/env.js").Env;
try {
  env = parseEnv();
} catch (error) {
  if (error instanceof ConfigurationError) {
    // No logger exists yet — configuration is what builds it — so this is the one
    // place a raw console write is correct.
    process.stderr.write(`${error.message}\n`);
    process.stderr.write(
      "\nCopy .env.example to .env and fill in the required values, then start again.\n",
    );
    process.exit(1);
  }
  throw error;
}

const { createLogger, serialiseError } = await import("./infra/logger.js");
const logger = createLogger(env);

process.on("unhandledRejection", (reason) => {
  logger.error(serialiseError(reason), "unhandled promise rejection");
});
process.on("uncaughtException", (error) => {
  logger.fatal(serialiseError(error), "uncaught exception; shutting down");
  // An uncaught exception leaves the process in an unknown state. Continuing would
  // risk serving inconsistent academic data, so it is treated as fatal.
  process.exit(1);
});

async function main(): Promise<void> {
  const { createContainer } = await import("./container.js");
  const { createApp } = await import("./app.js");
  const { createOperationalRouters } = await import("./operational.js");
  const { createMonitoringScheduler } = await import(
    "./modules/monitoring/monitoring.scheduler.js"
  );
  const { createMonitoringService } = await import("./modules/monitoring/monitoring.service.js");

  const container = await createContainer({ env, logger });
  logger.info(
    {
      db: container.deps.mongo.dbName,
      transactions: container.deps.mongo.supportsTransactions,
      cacheEnabled: env.CACHE_ENABLED,
      jobsEnabled: env.JOBS_ENABLED,
    },
    "container ready",
  );

  const operationalRouters = await createOperationalRouters(container);

  const app = createApp({
    env,
    logger,
    metrics: container.deps.metrics,
    deps: container.deps,
    passwordHasher: container.passwordHasher,
    operationalRouters,
  });

  /**
   * The attendance monitor.
   *
   * One process owns the schedule. Two instances would both run it, but that is safe by
   * design: the pass is idempotent and the notification dedupe key is enforced by a unique
   * index, so concurrent passes converge rather than duplicate.
   */
  const monitoring = createMonitoringScheduler({
    service: createMonitoringService(container.deps),
    logger,
    enabled: monitoringEnabled(env),
  });

  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info({ host: env.HOST, port: env.PORT, basePath: env.API_BASE_PATH }, "api listening");

    /**
     * The attendance monitor starts with the listener rather than before it, so a pass that
     * immediately finds overdue registers cannot run against a server that is not yet
     * accepting requests. It runs one pass on start, which is what makes an application
     * restart able to identify overdue submissions straight away.
     */
    monitoring.start();
  });

  /**
   * Connection timeouts are set explicitly. Node's defaults allow a socket to linger
   * for minutes, which means a dead client can hold a slot in the pool; the
   * keep-alive timeout is set above the typical reverse-proxy idle timeout so the
   * proxy, not the origin, is the side that closes an idle connection (avoiding the
   * well-known 502 race on a just-reused connection).
   */
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 0; // Per-request deadlines are enforced by middleware.

  /**
   * Graceful shutdown.
   *
   * On SIGTERM the server stops accepting new connections and waits for in-flight
   * requests, then closes the database and Redis. The deadline is deliberate: an
   * attendance submission that is mid-transaction must be allowed to commit, but the
   * process must not hang indefinitely waiting for a stuck connection.
   */
  let shuttingDown = false;
  const shutDown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "shutdown requested");

    const deadline = setTimeout(() => {
      logger.error("graceful shutdown exceeded its deadline; terminating");
      process.exit(1);
    }, 20_000);
    deadline.unref();

    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    logger.info("http server closed");

    try {
      monitoring.stop();
      await container.shutdown();
      logger.info("connections closed");
    } catch (error) {
      logger.error(serialiseError(error), "error while closing connections");
    }

    clearTimeout(deadline);
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutDown("SIGTERM"));
  process.on("SIGINT", () => void shutDown("SIGINT"));
}

main().catch((error: unknown) => {
  logger.fatal(serialiseError(error), "failed to start the API");
  process.exit(1);
});


/**
 * Whether the attendance monitor should run in this process.
 *
 * Off in the test environment, because a background timer in a test suite is a source of
 * nondeterministic failures, and on everywhere else. An operator can disable it explicitly
 * with `MONITORING_ENABLED=false` when running a one-off administrative script.
 */
function monitoringEnabled(env: import("./config/env.js").Env): boolean {
  if (env.NODE_ENV === "test") return false;
  return env.MONITORING_ENABLED !== false;
}
