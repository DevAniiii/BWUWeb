import { config as loadDotenv } from "dotenv";


loadDotenv({ path: [".env.local", ".env"], quiet: true });

const { parseEnv, ConfigurationError } = await import("./config/env.js");

let env: import("./config/env.js").Env;
try {
  env = parseEnv();
} catch (error) {
  if (error instanceof ConfigurationError) {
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

  const monitoring = createMonitoringScheduler({
    service: createMonitoringService(container.deps),
    logger,
    enabled: monitoringEnabled(env),
  });

  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info({ host: env.HOST, port: env.PORT, basePath: env.API_BASE_PATH }, "api listening");

    monitoring.start();
  });

  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 0;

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


function monitoringEnabled(env: import("./config/env.js").Env): boolean {
  if (env.NODE_ENV === "test") return false;
  return env.MONITORING_ENABLED !== false;
}
