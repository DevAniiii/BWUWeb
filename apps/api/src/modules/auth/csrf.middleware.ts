import type { RequestHandler } from "express";

import { CSRF_HEADER } from "@ams/contracts";

import type { Env } from "../../config/env.js";
import { AppError } from "../../infra/errors/app-error.js";
import { deriveCsrfToken, timingSafeEqualString } from "../../infra/crypto/tokens.js";


const EXEMPT_PREFIXES = [
  "/auth/login",
  "/auth/logout",
  "/auth/password/forgot",
  "/auth/password/reset",
  "/health",
  "/metrics",
  "/openapi.json",
];

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function isCsrfExempt(method: string, path: string): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return true;
  return EXEMPT_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function sessionIdFromCookie(request: { cookies?: Record<string, unknown> }, cookieName: string): string | null {
  const value = request.cookies?.[cookieName];
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function createCsrfMiddleware(env: Env): RequestHandler {
  return (request, _response, next) => {
    if (isCsrfExempt(request.method, request.path)) {
      next();
      return;
    }

    const sessionId = sessionIdFromCookie(request, env.SESSION_COOKIE_NAME);

    if (!sessionId) {
      next();
      return;
    }

    const presented = request.headers[CSRF_HEADER];

    if (typeof presented !== "string" || presented.length === 0) {
      next(
        new AppError(
          "PERMISSION_DENIED",
          "The security token for this request is missing. Reload the page and try again.",
          { status: 403, details: { reason: "csrf_missing" } },
        ),
      );
      return;
    }

    const expected = deriveCsrfToken(env.SESSION_SECRET, sessionId);
    if (!timingSafeEqualString(expected, presented)) {
      next(
        new AppError(
          "PERMISSION_DENIED",
          "The security token for this request is invalid. Reload the page and try again.",
          { status: 403, details: { reason: "csrf_mismatch" } },
        ),
      );
      return;
    }

    next();
  };
}