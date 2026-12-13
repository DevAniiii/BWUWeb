import { z } from "zod";

import { paginationMetaSchema } from "./primitives.js";


export const API_ERROR_CODES = [
  "VALIDATION_FAILED",
  "UNAUTHENTICATED",
  "SESSION_EXPIRED",
  "SESSION_INVALID",
  "PERMISSION_DENIED",
  "SCOPE_DENIED",
  "ACCOUNT_SUSPENDED",
  "ACCOUNT_LOCKED",
  "ACCOUNT_NOT_ACTIVE",
  "INVALID_CREDENTIALS",
  "PASSWORD_CHANGE_REQUIRED",
  "RATE_LIMITED",
  "NOT_FOUND",
  "CONFLICT",
  "DUPLICATE_RECORD",
  "REFERENTIAL_INTEGRITY",
  "ACADEMIC_RULE_VIOLATION",
  "RECORD_LOCKED",
  "ASSESSMENT_NOT_PUBLISHED",
  "INVALID_STATE_TRANSITION",
  "IDEMPOTENCY_KEY_REUSED",
  "PAYLOAD_TOO_LARGE",
  "UNSUPPORTED_MEDIA_TYPE",
  "DEPENDENCY_UNAVAILABLE",
  "SERVICE_DEGRADED",
  "INTERNAL_ERROR",
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export const API_ERROR_STATUS: Record<ApiErrorCode, number> = {
  VALIDATION_FAILED: 422,
  UNAUTHENTICATED: 401,
  SESSION_EXPIRED: 401,
  SESSION_INVALID: 401,
  PERMISSION_DENIED: 403,
  SCOPE_DENIED: 403,
  ACCOUNT_SUSPENDED: 403,
  ACCOUNT_LOCKED: 423,
  ACCOUNT_NOT_ACTIVE: 403,
  INVALID_CREDENTIALS: 401,
  PASSWORD_CHANGE_REQUIRED: 403,
  RATE_LIMITED: 429,
  NOT_FOUND: 404,
  CONFLICT: 409,
  DUPLICATE_RECORD: 409,
  REFERENTIAL_INTEGRITY: 409,
  ACADEMIC_RULE_VIOLATION: 422,
  RECORD_LOCKED: 423,
  ASSESSMENT_NOT_PUBLISHED: 404,
  INVALID_STATE_TRANSITION: 409,
  IDEMPOTENCY_KEY_REUSED: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  DEPENDENCY_UNAVAILABLE: 503,
  SERVICE_DEGRADED: 503,
  INTERNAL_ERROR: 500,
};

export const apiFieldIssueSchema = z.object({
  path: z.string(),
  code: z.string(),
  message: z.string(),
});

export const apiErrorSchema = z.object({
  code: z.enum(API_ERROR_CODES),
  message: z.string(),
  issues: z.array(apiFieldIssueSchema).optional(),
  requestId: z.string().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});

export type ApiFieldIssue = z.infer<typeof apiFieldIssueSchema>;
export type ApiError = z.infer<typeof apiErrorSchema>;

export const apiErrorResponseSchema = z.object({ error: apiErrorSchema });
export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;

export interface ApiSuccessResponse<T> {
  data: T;
  meta?: Record<string, unknown>;
}

export const paginatedMetaSchema = z
  .object({ pagination: paginationMetaSchema })
  .catchall(z.unknown());
export type PaginatedMeta = z.infer<typeof paginatedMetaSchema>;

export interface PaginatedResponse<T> {
  data: T[];
  meta: { pagination: z.infer<typeof paginationMetaSchema>; [key: string]: unknown };
}

export const IDEMPOTENCY_HEADER = "idempotency-key";
export const REQUEST_ID_HEADER = "x-request-id";
export const CSRF_HEADER = "x-csrf-token";
export const CSRF_COOKIE = "ams_csrf";
export const SESSION_COOKIE = "ams_sid";

export const BROWSER_SAFE_HEADERS = ["content-type", "accept"] as const;
