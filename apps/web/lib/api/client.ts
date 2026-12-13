import {
  API_ERROR_CODES,
  CSRF_COOKIE,
  CSRF_HEADER,
  IDEMPOTENCY_HEADER,
  REQUEST_ID_HEADER,
  type ApiErrorCode,
  type ApiFieldIssue,
  type PaginationMeta,
} from "@ams/contracts";


export const API_BASE_PATH = "/api/v1";
export const DEFAULT_TIMEOUT_MS = 20_000;

export type ApiFailureCode = ApiErrorCode | "NETWORK_ERROR" | "TIMEOUT";

const FALLBACK_CODE_BY_STATUS: Record<number, ApiErrorCode> = {
  400: "VALIDATION_FAILED",
  401: "UNAUTHENTICATED",
  403: "PERMISSION_DENIED",
  404: "NOT_FOUND",
  409: "CONFLICT",
  413: "PAYLOAD_TOO_LARGE",
  415: "UNSUPPORTED_MEDIA_TYPE",
  422: "VALIDATION_FAILED",
  423: "RECORD_LOCKED",
  429: "RATE_LIMITED",
  500: "INTERNAL_ERROR",
  503: "SERVICE_DEGRADED",
};

export class ApiError extends Error {
  readonly code: ApiFailureCode;
  readonly status: number;
  readonly issues: readonly ApiFieldIssue[];
  readonly requestId: string | null;
  readonly details: Record<string, unknown>;

  constructor(input: {
    code: ApiFailureCode;
    message: string;
    status: number;
    issues?: readonly ApiFieldIssue[];
    requestId?: string | null;
    details?: Record<string, unknown>;
  }) {
    super(input.message);
    this.name = "ApiError";
    this.code = input.code;
    this.status = input.status;
    this.issues = input.issues ?? [];
    this.requestId = input.requestId ?? null;
    this.details = input.details ?? {};
  }

  get isAuthenticationFailure(): boolean {
    return (
      this.code === "SESSION_EXPIRED" ||
      this.code === "UNAUTHENTICATED" ||
      this.code === "SESSION_INVALID"
    );
  }

  get isPermissionFailure(): boolean {
    return (
      this.code === "PERMISSION_DENIED" ||
      this.code === "SCOPE_DENIED" ||
      this.code === "ACCOUNT_SUSPENDED" ||
      this.code === "ACCOUNT_NOT_ACTIVE" ||
      this.code === "PASSWORD_CHANGE_REQUIRED"
    );
  }

  get isNotFound(): boolean {
    return this.code === "NOT_FOUND" || this.code === "ASSESSMENT_NOT_PUBLISHED";
  }

  get isValidationFailure(): boolean {
    return this.code === "VALIDATION_FAILED" || this.issues.length > 0;
  }

  fieldError(path: string): string | undefined {
    return this.issues.find((issue) => issue.path === path)?.message;
  }

  get retryAfterSeconds(): number | null {
    const value = this.details["retryAfterSeconds"];
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  }

  static fromUnknown(error: unknown): ApiError {
    if (error instanceof ApiError) return error;
    if (error instanceof Error) {
      return new ApiError({ code: "NETWORK_ERROR", message: error.message, status: 0 });
    }
    return new ApiError({
      code: "NETWORK_ERROR",
      message: "The request could not be completed.",
      status: 0,
    });
  }
}

function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return typeof value === "string" && (API_ERROR_CODES as readonly string[]).includes(value);
}

function parseIssues(value: unknown): readonly ApiFieldIssue[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return [];
    const record = entry as Record<string, unknown>;
    const path = typeof record["path"] === "string" ? record["path"] : null;
    const message = typeof record["message"] === "string" ? record["message"] : null;
    if (path === null || message === null) return [];
    return [
      {
        path,
        message,
        code: typeof record["code"] === "string" ? record["code"] : "invalid",
      },
    ];
  });
}

function parseDetails(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

export function errorFromResponse(
  status: number,
  body: unknown,
  requestId: string | null,
): ApiError {
  const envelope =
    typeof body === "object" && body !== null && "error" in body
      ? ((body as { error?: unknown }).error as Record<string, unknown> | undefined)
      : undefined;

  if (envelope === undefined) {
    const fallback = FALLBACK_CODE_BY_STATUS[status] ?? "INTERNAL_ERROR";
    const message =
      status === 0
        ? "The server could not be reached."
        : status >= 500
          ? `The server returned an unexpected response (${String(status)}). This is usually a gateway problem rather than a problem with your request.`
          : `The request failed with status ${String(status)}.`;
    return new ApiError({ code: fallback, message, status, requestId });
  }

  const code = isApiErrorCode(envelope["code"])
    ? envelope["code"]
    : (FALLBACK_CODE_BY_STATUS[status] ?? "INTERNAL_ERROR");
  const message =
    typeof envelope["message"] === "string" && envelope["message"].length > 0
      ? envelope["message"]
      : "The request could not be completed.";

  return new ApiError({
    code,
    message,
    status,
    issues: parseIssues(envelope["issues"]),
    requestId:
      typeof envelope["requestId"] === "string" ? envelope["requestId"] : requestId,
    details: parseDetails(envelope["details"]),
  });
}

export function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const prefix = `${name}=`;
  for (const part of document.cookie.split(";")) {
    const entry = part.trim();
    if (entry.startsWith(prefix)) return decodeURIComponent(entry.slice(prefix.length));
  }
  return null;
}

export type QueryPrimitive = string | number | boolean | null | undefined;
export type QueryInput = Record<string, QueryPrimitive | readonly QueryPrimitive[]>;

export function buildQueryString(query: QueryInput | undefined): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [key, raw] of Object.entries(query)) {
    if (raw === undefined || raw === null || raw === "") continue;
    const values = Array.isArray(raw) ? raw : [raw];
    for (const value of values) {
      if (value === undefined || value === null || value === "") continue;
      params.append(key, typeof value === "boolean" ? String(value) : String(value));
    }
  }
  const serialised = params.toString();
  return serialised.length > 0 ? `?${serialised}` : "";
}

function newRequestId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `req-${String(Date.now())}-${String(Math.random()).slice(2, 10)}`;
}

export type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export interface RequestOptions {
  readonly method?: HttpMethod;
  readonly body?: unknown;
  readonly query?: QueryInput;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly headers?: Record<string, string>;
  readonly idempotencyKey?: string;
}

export interface ApiEnvelope<T> {
  readonly data: T;
  readonly meta?: Record<string, unknown>;
}

export interface PaginatedResult<T> {
  readonly data: readonly T[];
  readonly pagination: PaginationMeta;
  readonly meta: Record<string, unknown>;
}

const SAFE_METHODS = new Set<HttpMethod>(["GET"]);

async function performFetch(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onAbort = () => {
    controller.abort();
  };
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (timedOut) {
      throw new ApiError({
        code: "TIMEOUT",
        message: `The request took longer than ${String(Math.round(timeoutMs / 1000))} seconds. Check your connection and try again.`,
        status: 0,
      });
    }
    if (signal?.aborted === true) throw error;
    throw new ApiError({
      code: "NETWORK_ERROR",
      message: "The server could not be reached. Check your connection and try again.",
      status: 0,
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<ApiEnvelope<T>> {
  const method: HttpMethod = options.method ?? "GET";
  const requestId = newRequestId();
  const url = `${API_BASE_PATH}${path}${buildQueryString(options.query)}`;

  const headers: Record<string, string> = {
    Accept: "application/json",
    [REQUEST_ID_HEADER]: requestId,
    ...options.headers,
  };

  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  if (!SAFE_METHODS.has(method)) {
    const csrfToken = readCookie(CSRF_COOKIE);
    if (csrfToken !== null && csrfToken.length > 0) headers[CSRF_HEADER] = csrfToken;
    if (options.idempotencyKey !== undefined) {
      headers[IDEMPOTENCY_HEADER] = options.idempotencyKey;
    }
  }

  const response = await performFetch(
    url,
    {
      method,
      headers,
      credentials: "include",
      cache: "no-store",
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    },
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    options.signal,
  );

  const text = await response.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) throw errorFromResponse(response.status, parsed, requestId);

  if (parsed === null) {
    if (response.status === 204) return { data: undefined as T };
    throw new ApiError({
      code: "INTERNAL_ERROR",
      message: "The server returned an empty response.",
      status: response.status,
      requestId,
    });
  }

  if (typeof parsed !== "object" || parsed === null || !("data" in parsed)) {
    throw new ApiError({
      code: "INTERNAL_ERROR",
      message: "The server returned a response in an unexpected shape.",
      status: response.status,
      requestId,
    });
  }

  return parsed as ApiEnvelope<T>;
}

export async function apiData<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const envelope = await apiRequest<T>(path, options);
  return envelope.data;
}

export async function apiPaginated<T>(
  path: string,
  options: RequestOptions = {},
): Promise<PaginatedResult<T>> {
  const envelope = await apiRequest<readonly T[]>(path, options);
  const meta = envelope.meta ?? {};
  const pagination = meta["pagination"];
  if (typeof pagination !== "object" || pagination === null) {
    throw new ApiError({
      code: "INTERNAL_ERROR",
      message: "The server returned a paginated response without pagination metadata.",
      status: 200,
    });
  }
  return {
    data: envelope.data,
    pagination: pagination as PaginationMeta,
    meta,
  };
}
