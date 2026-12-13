import type { NextFunction, Request, Response } from "express";
import { Error as MongooseError } from "mongoose";

import type { ApiError, ApiFieldIssue } from "@ams/contracts";

import type { Env } from "../../config/env.js";
import { AppError } from "../errors/app-error.js";
import { serialiseError, type Logger } from "../logger.js";
import { getRequestId } from "./request-context.js";
import { buildErrorBody } from "./respond.js";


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

function translateKnownError(error: unknown): AppError | null {
  if (isDuplicateKeyError(error)) {
    const { issues, message } = duplicateKeyToIssues(error);
    return new AppError("DUPLICATE_RECORD", message, { issues });
  }

  if (error instanceof MongooseError.ValidationError) {
    const issues: ApiFieldIssue[] = Object.entries(error.errors).map(([path, detail]) => ({
      path,
      code: detail.kind ?? "invalid",
      message: detail.message,
    }));
    return new AppError("VALIDATION_FAILED", "Some values are not acceptable", { issues });
  }

  if (error instanceof MongooseError.CastError) {
    return new AppError("VALIDATION_FAILED", "The request contains an invalid identifier", {
      issues: [{ path: error.path, code: "invalid_type", message: "Not a valid identifier" }],
    });
  }

  if (error instanceof MongooseError.DocumentNotFoundError) {
    return new AppError("NOT_FOUND", "The record no longer exists");
  }

  if (error instanceof MongooseError.StrictModeError) {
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

    if (resolved.code === "SESSION_EXPIRED" || resolved.code === "SESSION_INVALID") {
      res.clearCookie(env.SESSION_COOKIE_NAME, { path: "/" });
      res.clearCookie(env.CSRF_COOKIE_NAME, { path: "/" });
    }

    res.status(resolved.status).json(buildErrorBody(body));
  };
}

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
