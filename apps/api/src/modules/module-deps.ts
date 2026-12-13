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
  readonly authenticate: RequestHandler;
  readonly optionalAuth: RequestHandler;
  readonly requirePermission: (...permissions: Permission[]) => RequestHandler;
  readonly requireAnyPermission: (...permissions: Permission[]) => RequestHandler;
  readonly requireRole: (...roles: string[]) => RequestHandler;
  readonly requireCsrf: RequestHandler;
  readonly idempotency: RequestHandler;
}

export type Deps = ModuleDeps;

export function principalOf(request: {
  auth?: AuthenticatedPrincipal;
}): AuthenticatedPrincipal {
  if (!request.auth) {
    throw new Error("Route is missing authenticate middleware; no principal is attached");
  }
  return request.auth;
}

export function optionalPrincipalOf(request: {
  auth?: AuthenticatedPrincipal;
}): AuthenticatedPrincipal | null {
  return request.auth ?? null;
}
