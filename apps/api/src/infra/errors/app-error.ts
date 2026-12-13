import {
  API_ERROR_STATUS,
  type ApiErrorCode,
  type ApiFieldIssue,
} from "@ams/contracts";

/**
 * The application error type.
 *
 * Every expected failure — a record that does not exist, a permission the caller
 * lacks, a duplicate enrolment — is raised as an `AppError` carrying a code from
 * the shared catalogue. That gives three things a raw `throw new Error` cannot:
 *
 *  - a stable machine-readable code the client can branch on;
 *  - an HTTP status that is chosen once, next to the meaning of the failure;
 *  - a hard boundary between *expected* failures, whose messages are safe to
 *    return, and *unexpected* ones, whose details must never leave the server.
 *
 * `isOperational` is what the error handler uses to decide whether to expose the
 * message. Anything that is not an `AppError` is treated as a bug and reported to
 * the client as a generic `INTERNAL_ERROR` with only a correlation id.
 */

export interface AppErrorOptions {
  /** Overrides the catalogue default, e.g. 403 instead of 409 for a scope denial. */
  readonly status?: number;
  readonly issues?: readonly ApiFieldIssue[];
  readonly details?: Readonly<Record<string, unknown>>;
  /** Wraps the underlying cause for logging; never serialised to the client. */
  readonly cause?: unknown;
}

export class AppError extends Error {
  public override readonly name: string = "AppError";
  public readonly code: ApiErrorCode;
  public readonly status: number;
  public readonly issues?: readonly ApiFieldIssue[];
  public readonly details?: Readonly<Record<string, unknown>>;
  public override readonly cause?: unknown;
  /** Expected failures are safe to describe to the caller. */
  public readonly isOperational = true;

  constructor(code: ApiErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message);
    this.code = code;
    this.status = options.status ?? API_ERROR_STATUS[code];
    this.issues = options.issues;
    this.details = options.details;
    this.cause = options.cause;
    Error.captureStackTrace?.(this, AppError);
  }

  static isAppError(value: unknown): value is AppError {
    return value instanceof AppError;
  }
}

/** 422 with per-field detail, produced by the request validator. */
export function validationError(
  message: string,
  issues: readonly ApiFieldIssue[],
): AppError {
  return new AppError("VALIDATION_FAILED", message, { issues });
}

export function notFound(resource: string, identifier?: string): AppError {
  return new AppError(
    "NOT_FOUND",
    identifier ? `${resource} ${identifier} was not found` : `${resource} was not found`,
  );
}

export function unauthenticated(message = "Sign in to continue"): AppError {
  return new AppError("UNAUTHENTICATED", message);
}

export function sessionExpired(message = "Your session has expired. Sign in again."): AppError {
  return new AppError("SESSION_EXPIRED", message);
}

/**
 * The caller is authenticated and holds the permission, but not for *this* record.
 *
 * The message is intentionally vague. Telling an unauthorised caller that a record
 * exists but belongs to someone else leaks the existence of academic records.
 */
export function scopeDenied(message = "You do not have access to this record"): AppError {
  return new AppError("SCOPE_DENIED", message, { status: 403 });
}

export function permissionDenied(permission?: string): AppError {
  return new AppError(
    "PERMISSION_DENIED",
    permission
      ? `Your role does not include the “${permission}” capability`
      : "You do not have permission to perform this action",
    { status: 403 },
  );
}

export function conflict(message: string, details?: Record<string, unknown>): AppError {
  return new AppError("CONFLICT", message, { details });
}

export function duplicateRecord(message: string, details?: Record<string, unknown>): AppError {
  return new AppError("DUPLICATE_RECORD", message, { details });
}

export function academicRuleViolation(
  message: string,
  details?: Record<string, unknown>,
): AppError {
  return new AppError("ACADEMIC_RULE_VIOLATION", message, { details });
}

export function recordLocked(message: string, details?: Record<string, unknown>): AppError {
  return new AppError("RECORD_LOCKED", message, { details });
}

export function invalidStateTransition(message: string): AppError {
  return new AppError("INVALID_STATE_TRANSITION", message);
}

export function referentialIntegrity(message: string): AppError {
  return new AppError("REFERENTIAL_INTEGRITY", message);
}

export function rateLimited(retryAfterSeconds: number, message?: string): AppError {
  return new AppError(
    "RATE_LIMITED",
    message ?? "Too many requests. Try again shortly.",
    { details: { retryAfterSeconds } },
  );
}

/** A dependency the request genuinely cannot proceed without is unavailable. */
export function dependencyUnavailable(dependency: string, cause?: unknown): AppError {
  return new AppError(
    "DEPENDENCY_UNAVAILABLE",
    `The ${dependency} service is temporarily unavailable. Try again shortly.`,
    { cause },
  );
}

export function internalError(message = "Something went wrong", cause?: unknown): AppError {
  const error = new AppError("INTERNAL_ERROR", message, { cause });
  return error;
}

/** Payload larger than the configured request limit. */
export function payloadTooLarge(limitBytes: number): AppError {
  return new AppError(
    "PAYLOAD_TOO_LARGE",
    `The request body exceeds the ${Math.round(limitBytes / 1024)} KB limit`,
  );
}

export function unsupportedMediaType(expected: string): AppError {
  return new AppError("UNSUPPORTED_MEDIA_TYPE", `Expected ${expected}`);
}
