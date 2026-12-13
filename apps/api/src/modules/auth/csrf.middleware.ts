import type { RequestHandler } from "express";

import { CSRF_HEADER } from "@ams/contracts";

import type { Env } from "../../config/env.js";
import { AppError } from "../../infra/errors/app-error.js";
import { deriveCsrfToken, timingSafeEqualString } from "../../infra/crypto/tokens.js";

/**
 * CSRF protection.
 *
 * Authentication uses a cookie, so the browser attaches the session automatically to
 * *any* request to this origin — including one triggered by a form on an attacker's
 * page. `SameSite=Lax` blocks the common cases, but it is a browser behaviour rather
 * than a server-side guarantee, so it is backed up here by the double-submit pattern.
 *
 * At sign-in the server derives a token as
 * `HMAC-SHA256(SESSION_SECRET, "csrf:" + sessionId)` and returns it to the client, which
 * echoes it in the `x-csrf-token` header on every mutating request. A cross-origin
 * attacker can cause the cookie to be sent but cannot read it — the same-origin policy
 * prevents reading a response it cannot see — so it cannot populate the header.
 *
 * ## Why this reads the cookie itself instead of `req.auth`
 *
 * The first version derived the expected token from `req.auth.sessionId`, which meant
 * `authenticate` had to run *before* this middleware. Every route was written the other
 * way round (`requireCsrf, authenticate, …`), so every mutating request was rejected
 * with "cannot be verified" — CSRF protection that fails closed on all traffic is
 * secure and completely unusable.
 *
 * Reading the session cookie directly removes the ordering dependency entirely: the
 * token is bound to the same identifier the session middleware will look up, and this
 * middleware no longer cares which order the two are mounted in. It also means CSRF
 * verification does not need a Redis round trip.
 *
 * Comparison is constant-time: a short-circuiting `===` would leak the length of the
 * matching prefix to an attacker able to measure response times.
 */

/**
 * Routes reachable without a session, and therefore without a CSRF token. Each is
 * justified:
 *
 *  - `/auth/login` and `/auth/password/*` run *before* a session exists. They are
 *    protected instead by strict rate limiting (`RATE_LIMIT_LOGIN_ATTEMPTS` per 15
 *    minutes per IP *and* per account) and by `SameSite=Lax`. A forged sign-in can only
 *    log the attacker into an account whose password they already know.
 *  - `/health`, `/metrics` and `/openapi.json` are read-only operational endpoints
 *    scraped by infrastructure, not by a browser.
 */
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

/** Reads the session identifier straight from the cookie jar. */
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
      /**
       * No session at all. A mutating request without a credential is not a CSRF
       * attack — there is nothing to forge — and the `authenticate` middleware is
       * responsible for rejecting it with a 401, which is the accurate answer. Answering
       * 403 here would tell the client its "security token" was wrong when in fact it
       * never signed in.
       */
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