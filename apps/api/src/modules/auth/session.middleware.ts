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


export const RENEWAL_INTERVAL_MS = 60_000;

export interface SessionMiddleware {
  readonly authenticate: RequestHandler;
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

export function clearSessionCookies(response: Response, env: Env): void {
  response.clearCookie(env.SESSION_COOKIE_NAME, { path: "/" });
  response.clearCookie(env.CSRF_COOKIE_NAME, { path: "/" });
}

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
    degraded,
  };
}

export function createSessionMiddleware(
  deps: Pick<Deps, "env" | "logger" | "sessions" | "settings">,
): SessionMiddleware {
  const { env, sessions } = deps;

  async function resolveSession(request: Request, response: Response): Promise<SessionResolution> {
    const sessionId = readCookie(request, env.SESSION_COOKIE_NAME);
    if (!sessionId) return { kind: "anonymous" };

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
        return { kind: "stale" };
      }
      response.setHeader("X-Session-Renewed", "true");
    }

    const principal: AuthenticatedPrincipal = {
      userId: session.userId,
      sessionId: session.id,
      roles: account.roles,
      primaryRole: account.primaryRole,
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
          clearSessionCookies(response, env);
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

export { toIso };
