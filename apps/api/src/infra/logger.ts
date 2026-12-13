import pino, { type Logger, type LoggerOptions } from "pino";

import type { Env } from "../config/env.js";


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

export function createSilentLogger(): Logger {
  return pino({ level: "silent" });
}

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
