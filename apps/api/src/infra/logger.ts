import pino, { type Logger, type LoggerOptions } from "pino";

import type { Env } from "../config/env.js";

/**
 * Structured logging.
 *
 * Every log line is JSON with a stable set of base fields, so a log aggregator can
 * filter by `service`, `env` and `requestId` without parsing prose. Redaction is
 * configured centrally rather than trusted to call sites: a single `logger.info({
 * user })` must not be able to write a password hash or a session cookie to disk.
 *
 * The redaction paths deliberately cover the shapes that actually occur — request
 * headers, cookies, and the `password`/`passwordHash`/`token` fields on our own
 * payloads — plus a `*.` wildcard form so nested objects are covered too.
 */

const REDACTED = "[redacted]";

export const REDACTION_PATHS: readonly string[] = [
  "req.headers.cookie",
  "req.headers.authorization",
  "req.headers['x-csrf-token']",
  "req.headers['idempotency-key']",
  "res.headers['set-cookie']",
  "password",
  "currentPassword",
  "newPassword",
  "temporaryPassword",
  "passwordHash",
  "password_hash",
  "*.password",
  "*.currentPassword",
  "*.newPassword",
  "*.temporaryPassword",
  "*.passwordHash",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "*.csrfToken",
  "*.sessionId",
  "*.sid",
  "*.secret",
  "*.passwordResetToken",
  // Connection strings carry credentials; they must never be logged verbatim.
  "*.uri",
  "*.connectionString",
  "*.MONGODB_URI",
  "*.REDIS_URL",
  "*.REDIS_PASSWORD",
  "*.SESSION_SECRET",
];

export function createLoggerOptions(env: Env): LoggerOptions {
  const options: LoggerOptions = {
    level: env.LOG_LEVEL,
    base: {
      service: env.SERVICE_NAME,
      env: env.NODE_ENV,
      instance: env.INSTANCE_ID ?? `${process.pid}`,
    },
    // ISO timestamps sort correctly in plain-text log stores and are unambiguous
    // about the zone, unlike the pino default of epoch milliseconds.
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [...REDACTION_PATHS],
      censor: REDACTED,
      remove: false,
    },
    formatters: {
      level: (label) => ({ level: label }),
    },
  };

  if (env.LOG_PRETTY) {
    options.transport = {
      target: "pino-pretty",
      options: {
        colorize: true,
        translateTime: "SYS:HH:MM:ss.l",
        ignore: "pid,hostname,service,env,instance",
        messageFormat: "{service} {msg}",
      },
    };
  }

  return options;
}

export function createLogger(env: Env): Logger {
  return pino(createLoggerOptions(env));
}

/** A logger that discards output, used in unit tests that do not assert on logs. */
export function createSilentLogger(): Logger {
  return pino({ level: "silent" });
}

/**
 * Serialises an unknown thrown value into loggable fields.
 *
 * Stack traces are logged server-side but are never returned to a client; the API
 * error handler is responsible for that separation.
 */
export function serialiseError(error: unknown): {
  err: { type: string; message: string; stack?: string; code?: string };
} {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return {
      err: {
        type: error.name,
        message: error.message,
        stack: error.stack,
        ...(typeof code === "string" ? { code } : {}),
      },
    };
  }
  return { err: { type: "UnknownError", message: String(error) } };
}

export type { Logger };
