import type { NextFunction, Request, RequestHandler, Response } from "express";

import type { Permission } from "@ams/contracts";

import { unauthenticated, sessionExpired } from "../../infra/errors/app-error.js";
import {
  cookieOptions,
  csrfCookieOptions,
} from "../../infra/http/security.js";
import { requireIso, toIso } from "../../infra/serialisation.js";
import type { Env } from "../../config/env.js";
import type { SessionRecord } from "../../infra/session/session-store.js";
import type { AuthenticatedPrincipal } from "../../types/express.js";
import type { Deps } from "../module-deps.js";
import { toSessionUserDto, } from "../users/user.serialiser.js";
import { AccountsModel, type PrincipalSnapshot } from "../users/users.service.js";

/**
 * Session resolution.
 *
 * Every authenticated request performs one Redis lookup. That cost is the price of
 * instant, server-controlled revocation, and it is the reason a suspended account or
 * a changed password takes effect on the next request rather than whenever a token
 * happens to expire.
 *
 * ## Fail-closed against a Redis outage
 *
 * When the session store is unreachable, `sessions.get()` throws
 * `DEPENDENCY_UNAVAILABLE` (503). This middleware deliberately does **not** catch
 * that and continue as an anonymous request: an outage must never widen access, and
 * "the store is down, so let them in" is how a session store outage becomes an
 * authorisation bypass. The 503 propagates to the error handler.
 *
 * ## Sliding renewal
 *
 * Extending the idle window is a Redis write, so it happens at most once per
 * {@link RENEWAL_INTERVAL_MS} per session — a request that arrives within a minute of
 * the last renewal attaches the principal and performs no write. The absolute
 * lifetime is enforced inside `touch`, which refuses to extend past
 * `createdAt + absoluteTimeoutHours` and destroys the session instead.
 */

/** Minimum gap between two sliding renewals of the same session. */
export const RENEWAL_INTERVAL_MS = 60_000;

export interface SessionMiddleware {
  /** Requires a valid session; attaches `req.auth`. */
  readonly authenticate: RequestHandler;
  /** Attaches `req.auth` when a session exists and continues otherwise. */
  readonly optionalAuth: RequestHandler;
}

type SessionResolution =
  | { readonly kind: "anonymous" }
  | { readonly kind: "stale" }
  | {
      readonly kind: "authenticated";
      readonly principal: AuthenticatedPrincipal;
      readonly session: SessionRecord;
    };

function readCookie(request: Request, name: string): string | null {
  const cookies = (request as Request & { cookies?: Record<string, unknown> }).cookies;
  const value = cookies?.[name];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Removes both cookies so a browser stops presenting a rejected credential. */
export function clearSessionCookies(response: Response, env: Env): void {
  response.clearCookie(env.SESSION_COOKIE_NAME, { path: "/" });
  response.clearCookie(env.CSRF_COOKIE_NAME, { path: "/" });
}

/**
 * Writes the session and CSRF cookies for a freshly issued session.
 *
 * The CSRF cookie is intentionally readable by JavaScript — the client must echo it
 * in a header — while the session cookie is `HttpOnly`, so an XSS foothold cannot
 * exfiltrate the credential itself. Neither cookie is `signed`: the session id is a
 * 256-bit random value, so a signature would add a shared-secret dependency without
 * adding resistance to guessing.
 */
export function setSessionCookies(
  response: Response,
  env: Env,
  session: SessionRecord,
  csrfToken: string,
): void {
  const maxAgeMs = Math.max(0, session.expiresAt - Date.now());
  response.cookie(env.SESSION_COOKIE_NAME, session.id, cookieOptions(env, maxAgeMs));
  response.cookie(env.CSRF_COOKIE_NAME, csrfToken, csrfCookieOptions(env, maxAgeMs));
}

/** The session payload shared by sign-in, session refresh and password change. */
export function buildSessionResponse(
  principal: PrincipalSnapshot,
  session: SessionRecord,
  csrfToken: string,
  degraded = false,
): {
  user: ReturnType<typeof toSessionUserDto>;
  csrfToken: string;
  expiresAt: string;
  degraded: boolean;
} {
  return {
    user: toSessionUserDto(principal),
    csrfToken,
    expiresAt: requireIso(session.expiresAt),
    // This deployment never serves a session without Redis: no session means no
    // request. The flag exists in the contract for the documented degraded mode and
    // is reported honestly rather than omitted.
    degraded,
  };
}

export function createSessionMiddleware(
  deps: Pick<Deps, "env" | "logger" | "sessions" | "settings">,
): SessionMiddleware {
  const { env, sessions } = deps;

  /**
   * Resolves the cookie to a principal, applying every invalidation rule.
   *
   * Returns a discriminated result rather than throwing for the "stale" case, so the
   * two middlewares can differ in how they treat it (401 versus anonymous) without
   * duplicating the checks.
   */
  async function resolveSession(request: Request, response: Response): Promise<SessionResolution> {
    const sessionId = readCookie(request, env.SESSION_COOKIE_NAME);
    if (!sessionId) return { kind: "anonymous" };

    // Throws DEPENDENCY_UNAVAILABLE when Redis is down. Never caught here.
    const session = await sessions.get(sessionId);
    if (!session) return { kind: "stale" };

    const account = await AccountsModel.findById(session.userId).select(
      "status tokenVersion mustChangePassword roles primaryRole",
    );
    if (
      !account ||
      account.status !== "active" ||
      account.tokenVersion !== session.tokenVersion
    ) {
      // A revoked, migrated or suspended account: remove the record so a stale
      // cookie cannot be retried, then let the caller decide the response.
      await sessions.destroy(sessionId);
      return { kind: "stale" };
    }

    if (Date.now() - session.lastSeenAt >= RENEWAL_INTERVAL_MS) {
      const security = (await deps.settings.get()).security;
      const idleTtlSeconds = session.rememberMe
        ? security.rememberMeTimeoutDays * 24 * 60 * 60
        : security.idleTimeoutMinutes * 60;
      const absoluteCeilingMs = session.rememberMe
        ? security.rememberMeTimeoutDays * 24 * 60 * 60 * 1000
        : security.absoluteTimeoutHours * 60 * 60 * 1000;
      const renewed = await sessions.touch(
        session.id,
        idleTtlSeconds,
        session.createdAt + absoluteCeilingMs,
      );
      if (!renewed) {
        // The absolute ceiling was reached; `touch` has already removed the record.
        return { kind: "stale" };
      }
      response.setHeader("X-Session-Renewed", "true");
    }

    const principal: AuthenticatedPrincipal = {
      userId: session.userId,
      sessionId: session.id,
      roles: account.roles,
      primaryRole: account.primaryRole,
      // The permission snapshot is taken from the session record on the hot path so
      // an authenticated request does not re-resolve institutional settings. The
      // consequence is stated plainly: a *grant* reaches a live session at the next
      // sign-in (and immediately through `GET /auth/session`, which re-resolves),
      // while an *immediate* revocation is applied by changing the account status,
      // which invalidates this session through `tokenVersion`.
      permissions: session.permissions,
      tokenVersion: session.tokenVersion,
      mustChangePassword: account.mustChangePassword,
      accountStatus: account.status,
    };

    return { kind: "authenticated", principal, session };
  }

  function run(
    request: Request,
    response: Response,
    next: NextFunction,
    onAnonymous: () => void,
  ): void {
    void (async () => {
      const resolution = await resolveSession(request, response);
      switch (resolution.kind) {
        case "anonymous":
          onAnonymous();
          return;
        case "stale":
          // Clear the cookies either way: the credential is unusable, and leaving it
          // in place makes every subsequent navigation fail identically.
          clearSessionCookies(response, env);
          if (resolution.kind === "stale") {
            // `authenticate` rejects; `optionalAuth` continues anonymously. The
            // branch is expressed by the callback rather than by the caller.
          }
          return;
        case "authenticated":
          request.auth = resolution.principal;
          next();
          return;
      }
    })().catch(next);
  }

  const authenticate: RequestHandler = (request, response, next) => {
    const sid = readCookie(request, env.SESSION_COOKIE_NAME);
    if (!sid) {
      next(unauthenticated());
      return;
    }
    void (async () => {
      const resolution = await resolveSession(request, response);
      if (resolution.kind === "authenticated") {
        request.auth = resolution.principal;
        next();
        return;
      }
      clearSessionCookies(response, env);
      next(sessionExpired());
    })().catch(next);
  };

  const optionalAuth: RequestHandler = (request, response, next) => {
    void (async () => {
      const resolution = await resolveSession(request, response);
      if (resolution.kind === "authenticated") {
        request.auth = resolution.principal;
        next();
        return;
      }
      if (resolution.kind === "stale") {
        clearSessionCookies(response, env);
      }
      next();
    })().catch(next);
  };

  return { authenticate, optionalAuth };
}

/** Re-exported so a route can render the same shape `/auth/session` returns. */
export { toIso };
