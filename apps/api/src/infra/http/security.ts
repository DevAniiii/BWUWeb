import cookieParser from "cookie-parser";
import cors, { type CorsOptions } from "cors";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";

import { CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE, } from "@ams/contracts";

import type { Env } from "../../config/env.js";
import type { Logger } from "../logger.js";
import { AppError, payloadTooLarge, unsupportedMediaType } from "../errors/app-error.js";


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

  if (env.TRUST_PROXY === "false") {
    app.set("trust proxy", false);
  } else if (/^\d+$/.test(env.TRUST_PROXY)) {
    app.set("trust proxy", Number.parseInt(env.TRUST_PROXY, 10));
  } else {
    app.set("trust proxy", env.TRUST_PROXY);
  }

  app.disable("x-powered-by");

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
          sandbox: [],
        },
      },
      strictTransportSecurity:
        env.NODE_ENV === "production"
          ? { maxAge: 63_072_000, includeSubDomains: true, preload: true }
          : false,
      referrerPolicy: { policy: "no-referrer" },
      crossOriginResourcePolicy: { policy: "same-site" },
      crossOriginOpenerPolicy: { policy: "same-origin" },
      crossOriginEmbedderPolicy: false,
      xFrameOptions: { action: "deny" },
      noSniff: true,
      permittedCrossDomainPolicies: { permittedPolicies: "none" },
      originAgentCluster: true,
      dnsPrefetchControl: { allow: false },
    }),
  );

  app.use((_req, res, next) => {
    if (!res.getHeader("Content-Security-Policy")) {
      res.setHeader("Content-Security-Policy", API_CSP);
    }
    next();
  });

  const allowedOrigins = new Set(env.CORS_ORIGINS);
  const corsOptions: CorsOptions = {
    origin(origin, callback) {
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

  app.use(
    express.json({
      limit: env.REQUEST_BODY_LIMIT_BYTES,
      strict: true,
      type: ["application/json", "application/*+json"],
    }),
  );

  app.use((error: unknown, _req: Request, _res: Response, next: NextFunction) => {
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

export function cookieOptions(env: Env, maxAgeMs: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: env.COOKIE_SECURE ?? env.NODE_ENV === "production",
    domain: env.COOKIE_DOMAIN,
    path: "/",
    maxAge: maxAgeMs,
  };
}

export function csrfCookieOptions(env: Env, maxAgeMs: number) {
  return { ...cookieOptions(env, maxAgeMs), httpOnly: false };
}

export const COOKIE_NAMES = {
  session: SESSION_COOKIE,
  csrf: CSRF_COOKIE,
} as const;
