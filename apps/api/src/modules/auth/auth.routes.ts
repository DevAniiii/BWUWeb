import { Router } from "express";

import {
  changePasswordRequestSchema,
  changeEmailRequestSchema,
  forgotPasswordRequestSchema,
  loginRequestSchema,
  resetPasswordRequestSchema,
  updateOwnProfileRequestSchema,
  type AuthSessionDto,
  type LoginRequest,
} from "@ams/contracts";

import type { Deps } from "../module-deps.js";
import { bodyOf, validateBody, idParamSchema, validateParams } from "../../infra/http/validate.js";
import { sendCreated, sendSuccess } from "../../infra/http/respond.js";
import { requirePrincipal } from "./authorization.middleware.js";
import { byAccountAndIp, byIp } from "../../infra/http/rate-limit.js";
import { deriveCsrfToken } from "../../infra/crypto/tokens.js";
import { requireIso, toIso } from "../../infra/serialisation.js";
import { scopeDenied } from "../../infra/errors/app-error.js";
import {
  buildSessionResponse,
  clearSessionCookies,
  setSessionCookies,
} from "./session.middleware.js";
import { createAuthService } from "./auth.service.js";
import { createUsersService } from "../users/users.service.js";

/**
 * Authentication routes.
 *
 * Every handler is three lines: read the validated payload, call the service, shape
 * the response. The interesting behaviour — timing equalisation, lockout, session
 * rotation, permission resolution — is in `auth.service.ts`, which is why it can be
 * unit-tested without an HTTP server.
 */

interface RateLimitRule {
  readonly name: string;
  readonly windowSeconds: number;
  readonly max: number;
}

export function createAuthRouter(deps: Deps, opts: { passwordHasher: Parameters<typeof createAuthService>[1]["passwordHasher"]; authService?: ReturnType<typeof createAuthService> }): Router {
  const router = Router();
  const users = createUsersService(deps, { passwordHasher: opts.passwordHasher });
  const auth = opts.authService ?? createAuthService(deps, { passwordHasher: opts.passwordHasher, settings: deps.settings, users });

  /**
   * Sign-in is throttled twice over.
   *
   * The account+IP limiter stops password guessing against one account from one
   * address. The IP-only limiter (with a higher ceiling) stops a single source
   * spraying many accounts — the credential-stuffing pattern that the first limiter
   * alone would not notice because each account sees only a handful of attempts.
   */
  const loginPerAccount: RateLimitRule = {
    name: "login-account",
    windowSeconds: 900,
    max: deps.env.RATE_LIMIT_LOGIN_ATTEMPTS,
  };
  const loginPerIp: RateLimitRule = {
    name: "login-ip",
    windowSeconds: 900,
    max: deps.env.RATE_LIMIT_LOGIN_ATTEMPTS * 5,
  };

  const requestContextOf = (request: Parameters<typeof requirePrincipal>[0] & { ip?: string; headers: Record<string, unknown> }) => ({
    ip: typeof request.ip === "string" ? request.ip : null,
    userAgent:
      typeof request.headers["user-agent"] === "string" ? request.headers["user-agent"] : null,
  });

  router.post(
    "/auth/login",
    deps.rateLimiter.middleware(loginPerIp, byIp),
    deps.rateLimiter.middleware(loginPerAccount, byAccountAndIp),
    validateBody(loginRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const input = bodyOf<LoginRequest>(request);
          const result = await auth.login(input, requestContextOf(request));
          setSessionCookies(response, deps.env, result.session, result.csrfToken);
          sendSuccess(
            response,
            buildSessionResponse(result.principal, result.session, result.csrfToken),
          );
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/auth/logout",
    deps.optionalAuth,
    (request, response, next) => {
      void (async () => {
        try {
          const sessionId = request.auth?.sessionId;
          if (sessionId) await auth.logout(sessionId, requestContextOf(request));
          // Cookies are cleared even when there was no session, so a browser cannot
          // be left holding a credential the server has already forgotten.
          clearSessionCookies(response, deps.env);
          sendSuccess(response, { success: true as const });
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get("/auth/session", deps.authenticate, (request, response, next) => {
    void (async () => {
      try {
        const principal = requirePrincipal(request);
        const { session } = await auth.getSession(principal.sessionId);
        const snapshot = await users.loadPrincipal(principal.userId);
        if (!snapshot) {
          clearSessionCookies(response, deps.env);
          throw scopeDenied();
        }
        sendSuccess(
          response,
          buildSessionResponse(
            snapshot,
            session,
            deriveCsrfToken(deps.env.SESSION_SECRET, principal.sessionId),
          ),
        );
      } catch (error) {
        next(error);
      }
    })();
  });

  router.post(
    "/auth/password/change",
    deps.authenticate,
    deps.requireCsrf,
    validateBody(changePasswordRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const principal = requirePrincipal(request);
          const input = bodyOf<{ currentPassword: string; newPassword: string }>(request);
          // Rotating the session here is deliberate: a password change is a
          // privilege change, so the previous credential must not remain usable.
          const result = await auth.changePassword(
            principal.userId,
            input.currentPassword,
            input.newPassword,
            principal.sessionId,
            requestContextOf(request),
          );
          setSessionCookies(response, deps.env, result.session, result.csrfToken);
          sendSuccess(
            response,
            buildSessionResponse(result.principal, result.session, result.csrfToken),
          );
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/auth/password/forgot",
    deps.rateLimiter.middleware(
      { name: "password-forgot", windowSeconds: 3600, max: 5 },
      byIp,
    ),
    validateBody(forgotPasswordRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { email } = bodyOf<{ email: string }>(request);
          const result = await auth.requestPasswordReset(email, requestContextOf(request));
          /**
           * The delivery token is deliberately NOT returned. This deployment has no
           * mail transport wired into `ModuleDeps`, so the token is handed to the
           * notification layer inside the service and the caller receives the same
           * generic acknowledgement whether or not the account exists — which is what
           * prevents the endpoint being used to enumerate institutional accounts.
           */
          sendSuccess(response, { accepted: true as const, message: result.message });
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/auth/password/reset",
    deps.rateLimiter.middleware({ name: "password-reset", windowSeconds: 3600, max: 10 }, byIp),
    validateBody(resetPasswordRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const input = bodyOf<{ token: string; newPassword: string }>(request);
          await auth.completePasswordReset(
            input.token,
            input.newPassword,
            requestContextOf(request),
          );
          clearSessionCookies(response, deps.env);
          sendSuccess(response, { success: true as const });
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post("/auth/sessions/revoke-all", deps.authenticate, deps.requireCsrf, (request, response, next) => {
    void (async () => {
      try {
        const principal = requirePrincipal(request);
        const revoked = await auth.revokeAllSessions(principal.userId, "Signed out of all devices");
        clearSessionCookies(response, deps.env);
        sendSuccess(response, { revoked });
      } catch (error) {
        next(error);
      }
    })();
  });

  // ————————————————————————————— own account —————————————————————————————

  router.get("/me", deps.authenticate, (request, response, next) => {
    void (async () => {
      try {
        const principal = requirePrincipal(request);
        const snapshot = await users.loadPrincipal(principal.userId);
        if (!snapshot) throw scopeDenied();
        const account = await users.findById(principal.userId);
        if (!account) throw scopeDenied();
        const { toAccountDto } = await import("../users/user.serialiser.js");
        sendSuccess(
          response,
          toAccountDto(snapshot.user, {
            studentProfile: snapshot.studentProfile,
            facultyProfile: snapshot.facultyProfile,
            permissions: snapshot.permissions,
          }),
        );
      } catch (error) {
        next(error);
      }
    })();
  });

  router.patch(
    "/me",
    deps.authenticate,
    deps.requireCsrf,
    validateBody(updateOwnProfileRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const principal = requirePrincipal(request);
          const input = bodyOf<Record<string, unknown>>(request);
          await users.updateOwnProfile(principal.userId, input);
          const snapshot = await users.loadPrincipal(principal.userId);
          if (!snapshot) throw scopeDenied();
          const { toAccountDto } = await import("../users/user.serialiser.js");
          sendSuccess(
            response,
            toAccountDto(snapshot.user, {
              studentProfile: snapshot.studentProfile,
              facultyProfile: snapshot.facultyProfile,
              permissions: snapshot.permissions,
            }),
          );
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/me/email",
    deps.authenticate,
    deps.requireCsrf,
    validateBody(changeEmailRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const principal = requirePrincipal(request);
          const input = bodyOf<{ email: string; currentPassword: string }>(request);
          await users.changeOwnEmail(principal.userId, input);
          sendSuccess(response, { email: input.email });
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  /**
   * The account's own live sessions.
   *
   * The current session is flagged so the UI can label it rather than leaving the
   * user to guess which row is the device they are holding. The session id is
   * returned, but it is an opaque server-side handle, not a credential: possessing it
   * confers nothing without the cookie, and it can only be used here to revoke a
   * session belonging to the same account.
   */
  router.get("/me/sessions", deps.authenticate, (request, response, next) => {
    void (async () => {
      try {
        const principal = requirePrincipal(request);
        const sessions = await deps.sessions.listForUser(principal.userId);
        const items: AuthSessionDto[] = sessions
          .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
          .map((session) => ({
            id: session.id,
            createdAt: requireIso(session.createdAt),
            lastSeenAt: requireIso(session.lastSeenAt),
            expiresAt: requireIso(session.expiresAt),
            ipAddress: session.ipAddress,
            userAgent: session.userAgent,
            current: session.id === principal.sessionId,
          }));
        sendSuccess(response, items);
      } catch (error) {
        next(error);
      }
    })();
  });

  router.delete(
    "/me/sessions/:id",
    deps.authenticate,
    deps.requireCsrf,
    validateParams(idParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const principal = requirePrincipal(request);
          const { id } = request.validated?.params as { id: string };
          const owned = await deps.sessions.listForUser(principal.userId);
          // Ownership is checked against the account's own session list, and a
          // session that is not theirs is reported as missing rather than forbidden —
          // a distinct error would confirm that the identifier exists.
          if (!owned.some((session) => session.id === id)) throw scopeDenied("Session not found");
          await deps.sessions.destroy(id);
          sendCreated(response, { revoked: 1 });
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  return router;
}

export { toIso };
