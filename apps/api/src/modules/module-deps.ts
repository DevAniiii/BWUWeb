import type { RequestHandler } from "express";

import type { Permission } from "@ams/contracts";

import type { Env } from "../config/env.js";
import type { CacheService } from "../infra/cache/cache.js";
import type { Metrics } from "../infra/metrics.js";
import type { Logger } from "../infra/logger.js";
import type { MongoContext } from "../infra/mongo.js";
import type { RateLimiter } from "../infra/http/rate-limit.js";
import type { AuditService } from "./audit/audit.service.js";
import type { SettingsService } from "./settings/settings.service.js";
import type { SessionStore } from "../infra/session/session-store.js";
import type { AuthenticatedPrincipal } from "../types/express.js";

/**
 * The composition contract.
 *
 * Every module router is created by a factory that receives this object. Modules
 * never import each other's services directly and never construct their own
 * connections, which is what keeps the dependency graph acyclic and makes a module
 * testable in isolation with stubs.
 *
 * The object is assembled exactly once, in `container.ts`. If a module needs
 * something that is not here, that is a signal to extend this contract rather than
 * to reach around it.
 */
export interface ModuleDeps {
  readonly env: Env;
  readonly logger: Logger;
  readonly mongo: MongoContext;
  readonly cache: CacheService;
  readonly metrics: Metrics;
  readonly audit: AuditService;
  readonly settings: SettingsService;
  readonly rateLimiter: RateLimiter;
  readonly sessions: SessionStore;
  /** Middleware that requires a valid session and attaches `req.auth`. */
  readonly authenticate: RequestHandler;
  /** Middleware that attaches `req.auth` when a session exists, and continues otherwise. */
  readonly optionalAuth: RequestHandler;
  /** Guards a route on one or more permissions from the shared catalogue. */
  readonly requirePermission: (...permissions: Permission[]) => RequestHandler;
  /** Guards a route on holding at least one of the listed permissions. */
  readonly requireAnyPermission: (...permissions: Permission[]) => RequestHandler;
  /** Guards a route on the account's primary role, used for portal-level separation. */
  readonly requireRole: (...roles: string[]) => RequestHandler;
  /** Rejects any mutating method without a valid CSRF token. */
  readonly requireCsrf: RequestHandler;
  /** Only present when a client supplied an `idempotency-key` header. */
  readonly idempotency: RequestHandler;
}

/** Convenience alias used by module routers to describe their dependency needs. */
export type Deps = ModuleDeps;

/**
 * The authenticated principal for the current request. Throws when called from a
 * route that forgot to mount `authenticate`, which turns a missing guard into a
 * loud failure rather than an anonymous request.
 */
export function principalOf(request: {
  auth?: AuthenticatedPrincipal;
}): AuthenticatedPrincipal {
  if (!request.auth) {
    throw new Error("Route is missing authenticate middleware; no principal is attached");
  }
  return request.auth;
}

/** The authenticated principal, or null for an anonymous request. */
export function optionalPrincipalOf(request: {
  auth?: AuthenticatedPrincipal;
}): AuthenticatedPrincipal | null {
  return request.auth ?? null;
}
