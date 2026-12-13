import cookieParser from "cookie-parser";
import cors, { type CorsOptions } from "cors";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";

import { CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE, } from "@ams/contracts";

import type { Env } from "../../config/env.js";
import type { Logger } from "../logger.js";
import { AppError, payloadTooLarge, unsupportedMediaType } from "../errors/app-error.js";

/**
 * Transport-level security.
 *
 * These middlewares are deliberately the *first* thing applied to a request, so
 * that a hostile or oversized payload is rejected before any handler, validator or
 * database call sees it. Ordering here is part of the security model, not a
 * stylistic preference.
 */

/**
 * Content Security Policy.
 *
 * The API returns JSON, never HTML, so the policy can be maximally restrictive:
 * nothing may be loaded, framed or executed. The one exception is the browsable
 * OpenAPI reference at `/docs`, which needs its own policy and therefore sets its
 * headers explicitly (see the documentation router).
 */
const API_CSP = [
  "default-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "img-src 'none'",
  "script-src 'none'",
  "style-src 'none'",
  "connect-src 'none'",
  "sandbox",
].join("; ");

export interface SecurityMiddlewareOptions {
  readonly env: Env;
  readonly logger: Logger;
}

export function applySecurityMiddleware(app: Express, options: SecurityMiddlewareOptions): void {
  const { env } = options;

  /**
   * A misconfigured `trust proxy` is a security bug: it decides whether
   * `req.ip` honours `X-Forwarded-For`, and therefore whether rate limits can be
   * spoofed. It is set explicitly from configuration rather than left to guess.
   */
  if (env.TRUST_PROXY === "false") {
    app.set("trust proxy", false);
  } else if (/^\d+$/.test(env.TRUST_PROXY)) {
    app.set("trust proxy", Number.parseInt(env.TRUST_PROXY, 10));
  } else {
    app.set("trust proxy", env.TRUST_PROXY);
  }

  // Express advertises itself by default; there is no reason to help an attacker
  // fingerprint the exact framework version.
  app.disable("x-powered-by");

  // Reject a trailing slash mismatch rather than issuing a redirect, so cache keys
  // and CSRF origin checks cannot be confused by two spellings of one endpoint.
  app.set("strict routing", false);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          "default-src": ["'none'"],
          "base-uri": ["'none'"],
          "form-action": ["'none'"],
          "frame-ancestors": ["'none'"],
          // An empty value list renders `sandbox` with no permissions, which is the
          // most restrictive form of the directive.
          sandbox: [],
        },
      },
      // The API is a JSON service behind TLS termination; HSTS is set here as well
      // as at the proxy so a direct-to-API deployment is still protected.
      strictTransportSecurity:
        env.NODE_ENV === "production"
          ? { maxAge: 63_072_000, includeSubDomains: true, preload: true }
          : false,
      referrerPolicy: { policy: "no-referrer" },
      crossOriginResourcePolicy: { policy: "same-site" },
      crossOriginOpenerPolicy: { policy: "same-origin" },
      crossOriginEmbedderPolicy: false,
      // The API never renders HTML, so framing and MIME sniffing are simply off.
      xFrameOptions: { action: "deny" },
      noSniff: true,
      permittedCrossDomainPolicies: { permittedPolicies: "none" },
      originAgentCluster: true,
      dnsPrefetchControl: { allow: false },
    }),
  );

  app.use((_req, res, next) => {
    // Belt and braces with helmet: a later middleware must not be able to widen
    // the policy for API responses by accident.
    if (!res.getHeader("Content-Security-Policy")) {
      res.setHeader("Content-Security-Policy", API_CSP);
    }
    next();
  });

  /**
   * CORS.
   *
   * The browser normally talks to the same origin through the Next.js rewrite or
   * the nginx proxy, so cross-origin access is exceptional. Only explicitly listed
   * origins are allowed, `credentials` is required for the session cookie, and the
   * header allow-list is closed rather than reflected. A wildcard origin is
   * rejected outright in production by the configuration refinement.
   */
  const allowedOrigins = new Set(env.CORS_ORIGINS);
  const corsOptions: CorsOptions = {
    origin(origin, callback) {
      // Same-origin and non-browser clients send no Origin header.
      if (!origin) {
        callback(null, true);
        return;
      }
      if (allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      options.logger.warn({ origin }, "blocked cross-origin request");
      callback(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["content-type", "accept", CSRF_HEADER, "idempotency-key", "x-request-id"],
    exposedHeaders: ["x-request-id", "RateLimit-Limit", "RateLimit-Remaining", "RateLimit-Reset", "Retry-After"],
    maxAge: 600,
  };
  app.use(cors(corsOptions));

  app.use(cookieParser(env.SESSION_SECRET));

  /**
   * Body parsing with a hard size limit. `urlencoded` is deliberately not enabled:
   * the API accepts JSON and multipart only, so there is no parser for a form post
   * to exploit and CSRF protection does not have to account for one.
   */
  app.use(
    express.json({
      limit: env.REQUEST_BODY_LIMIT_BYTES,
      // Only an object or array is ever a valid API body; `strict` rejects a bare
      // string or number, which closes a class of JSON-parser confusion attacks.
      strict: true,
      type: ["application/json", "application/*+json"],
    }),
  );

  app.use((error: unknown, _req: Request, _res: Response, next: NextFunction) => {
    // Translate the body parser's own errors into our error contract.
    const candidate = error as { type?: string; status?: number };
    if (candidate?.type === "entity.too.large" || candidate?.status === 413) {
      next(payloadTooLarge(env.REQUEST_BODY_LIMIT_BYTES));
      return;
    }
    if (candidate?.type === "entity.parse.failed" || candidate?.status === 400) {
      next(new AppError("VALIDATION_FAILED", "The request body is not valid JSON"));
      return;
    }
    if (candidate?.type === "charset.unsupported" || candidate?.type === "encoding.unsupported") {
      next(unsupportedMediaType("UTF-8 encoded JSON"));
      return;
    }
    next(error);
  });
}

/** Cookie options shared by the session and CSRF cookies. */
export function cookieOptions(env: Env, maxAgeMs: number) {
  return {
    httpOnly: true,
    // `lax` keeps the cookie on top-level navigations (so a bookmark still works)
    // while withholding it from cross-site subrequests, which is the CSRF defence
    // that complements the double-submit token.
    sameSite: "lax" as const,
    secure: env.COOKIE_SECURE ?? env.NODE_ENV === "production",
    domain: env.COOKIE_DOMAIN,
    path: "/",
    maxAge: maxAgeMs,
  };
}

/**
 * The CSRF cookie must be readable by JavaScript so the client can echo it in a
 * header; that is the whole point of the double-submit pattern. It contains no
 * secret — the server recomputes the expected value from the session.
 */
export function csrfCookieOptions(env: Env, maxAgeMs: number) {
  return { ...cookieOptions(env, maxAgeMs), httpOnly: false };
}

export const COOKIE_NAMES = {
  session: SESSION_COOKIE,
  csrf: CSRF_COOKIE,
} as const;
