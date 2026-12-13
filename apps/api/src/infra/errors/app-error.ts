import {
  API_ERROR_STATUS,
  type ApiErrorCode,
  type ApiFieldIssue,
} from "@ams/contracts";


export interface AppErrorOptions {
  readonly status?: number;
  readonly issues?: readonly ApiFieldIssue[];
  readonly details?: Readonly<Record<string, unknown>>;
  readonly cause?: unknown;
}

export class AppError extends Error {
  public override readonly name: string = "AppError";
  public readonly code: ApiErrorCode;
  public readonly status: number;
  public readonly issues?: readonly ApiFieldIssue[];
  public readonly details?: Readonly<Record<string, unknown>>;
  public override readonly cause?: unknown;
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

export function payloadTooLarge(limitBytes: number): AppError {
  return new AppError(
    "PAYLOAD_TOO_LARGE",
    `The request body exceeds the ${Math.round(limitBytes / 1024)} KB limit`,
  );
}

export function unsupportedMediaType(expected: string): AppError {
  return new AppError("UNSUPPORTED_MEDIA_TYPE", `Expected ${expected}`);
}
