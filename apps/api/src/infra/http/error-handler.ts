import type { NextFunction, Request, Response } from "express";
import { Error as MongooseError } from "mongoose";

import type { ApiError, ApiFieldIssue } from "@ams/contracts";

import type { Env } from "../../config/env.js";
import { AppError } from "../errors/app-error.js";
import { serialiseError, type Logger } from "../logger.js";
import { getRequestId } from "./request-context.js";
import { buildErrorBody } from "./respond.js";

/**
 * The single place a response becomes an error.
 *
 * Centralising this is a security control, not just tidiness. Three rules are
 * enforced here and nowhere else:
 *
 *  1. **Only expected failures describe themselves.** An `AppError` carries a
 *     message written for the caller. Anything else is a bug, and the client
 *     receives a generic `INTERNAL_ERROR` with a correlation id — never a stack
 *     trace, a driver message, or a database field name.
 *  2. **Every error is logged with its correlation id.** Operational failures must
 *     be visible server-side even when the client is told nothing useful.
 *  3. **Database errors are translated, not forwarded.** A raw `MongoServerError`
 *     leaks collection and index names, and a duplicate-key message leaks the
 *     value that collided.
 */

interface MongoDuplicateKeyError {
  code: number;
  keyPattern?: Record<string, unknown>;
  keyValue?: Record<string, unknown>;
  message: string;
}

function isDuplicateKeyError(error: unknown): error is MongoDuplicateKeyError {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === 11000
  );
}

/**
 * Turns a duplicate-key violation into a useful field error.
 *
 * The unique index is the last line of defence against duplicate academic records,
 * so when it fires the caller needs to know *which* value collided. The index name
 * and collection names are deliberately not included.
 */
function duplicateKeyToIssues(error: MongoDuplicateKeyError): {
  issues: ApiFieldIssue[];
  message: string;
} {
  const fields = Object.keys(error.keyPattern ?? error.keyValue ?? {});
  const humanised = fields.map((field) => field.replace(/\.\$?\w*$/, "").replace(/([A-Z])/g, " $1").toLowerCase());
  const issues: ApiFieldIssue[] = fields.map((field) => ({
    path: field,
    code: "duplicate",
    message: "This value already exists",
  }));
  const message =
    fields.length > 0
      ? `A record with this ${humanised.join(" and ")} already exists`
      : "A record with these details already exists";
  return { issues, message };
}

/**
 * Translation from the driver's error alphabet to ours.
 * Returns `null` when the error is not one we recognise, so the caller can fall
 * through to the generic handling rather than mislabelling a genuine bug.
 */
function translateKnownError(error: unknown): AppError | null {
  if (isDuplicateKeyError(error)) {
    const { issues, message } = duplicateKeyToIssues(error);
    return new AppError("DUPLICATE_RECORD", message, { issues });
  }

  if (error instanceof MongooseError.ValidationError) {
    const issues: ApiFieldIssue[] = Object.entries(error.errors).map(([path, detail]) => ({
      path,
      code: detail.kind ?? "invalid",
      // Mongoose writes these messages, and they describe the constraint rather
      // than the data, so they are safe to surface.
      message: detail.message,
    }));
    return new AppError("VALIDATION_FAILED", "Some values are not acceptable", { issues });
  }

  if (error instanceof MongooseError.CastError) {
    // A malformed identifier in a path parameter is a bad request, not a 500.
    return new AppError("VALIDATION_FAILED", "The request contains an invalid identifier", {
      issues: [{ path: error.path, code: "invalid_type", message: "Not a valid identifier" }],
    });
  }

  if (error instanceof MongooseError.DocumentNotFoundError) {
    return new AppError("NOT_FOUND", "The record no longer exists");
  }

  if (error instanceof MongooseError.StrictModeError) {
    // Reached only if a service bypassed the Zod allow-list; treat as a bug.
    return new AppError("INTERNAL_ERROR", "The request contained an unsupported field");
  }

  return null;
}

export function createErrorHandler(options: { env: Env; logger: Logger }) {
  const { env, logger } = options;

  return function errorHandler(
    error: unknown,
    req: Request,
    res: Response,
    next: NextFunction,
  ): void {
    if (res.headersSent) {
      // The response is already on the wire; the only correct action is to let
      // Express destroy the connection.
      next(error);
      return;
    }

    const requestId = getRequestId(req);
    const resolved = AppError.isAppError(error) ? error : translateKnownError(error);

    if (!resolved) {
      logger.error(
        { ...serialiseError(error), requestId, method: req.method, url: req.originalUrl },
        "unhandled error",
      );
      const body: ApiError = {
        code: "INTERNAL_ERROR",
        message: "Something went wrong. Quote the reference when contacting support.",
        requestId,
      };
      res.status(500).json(buildErrorBody(body));
      return;
    }

    // Expected failures are logged at a level that reflects their severity: a
    // failed sign-in is information, an unavailable dependency is a page.
    const level =
      resolved.status >= 500
        ? "error"
        : resolved.code === "RATE_LIMITED" || resolved.code === "INVALID_CREDENTIALS"
          ? "warn"
          : "debug";

    logger[level](
      {
        ...serialiseError(error),
        requestId,
        code: resolved.code,
        status: resolved.status,
        method: req.method,
        route: req.route ? String((req.route as { path?: string }).path) : req.path,
      },
      resolved.message,
    );

    const body: ApiError = {
      code: resolved.code,
      message: resolved.message,
      ...(resolved.issues && resolved.issues.length > 0
        ? { issues: resolved.issues.map((issue) => ({ ...issue })) }
        : {}),
      requestId,
      ...(resolved.details ? { details: { ...resolved.details } } : {}),
    };

    if (resolved.code === "RATE_LIMITED") {
      const retryAfter = resolved.details?.["retryAfterSeconds"];
      if (typeof retryAfter === "number") res.setHeader("Retry-After", String(retryAfter));
    }

    // A 401 must also clear the stale cookie, otherwise the browser keeps
    // presenting a credential the server has already rejected and every
    // subsequent navigation fails identically.
    if (resolved.code === "SESSION_EXPIRED" || resolved.code === "SESSION_INVALID") {
      res.clearCookie(env.SESSION_COOKIE_NAME, { path: "/" });
      res.clearCookie(env.CSRF_COOKIE_NAME, { path: "/" });
    }

    res.status(resolved.status).json(buildErrorBody(body));
  };
}

/** Terminal 404 handler for unmatched routes. */
export function notFoundHandler() {
  return (req: Request, res: Response): void => {
    const body: ApiError = {
      code: "NOT_FOUND",
      message: `No endpoint matches ${req.method} ${req.path}`,
      requestId: getRequestId(req),
    };
    res.status(404).json(buildErrorBody(body));
  };
}
