import type { NextFunction, Request, RequestHandler, Response } from "express";

import { IDEMPOTENCY_HEADER, } from "@ams/contracts";

import type { KeyValueStore } from "../cache/store.js";
import type { Logger } from "../logger.js";
import { AppError } from "../errors/app-error.js";
import { getRequestId } from "./request-context.js";


export interface IdempotencyOptions {
  readonly store: KeyValueStore;
  readonly prefix: string;
  readonly logger: Logger;
  readonly ttlSeconds: number;
}

interface StoredResponse {
  status: number;
  body: unknown;
  requestFingerprint: string;
}

const IN_PROGRESS = "__in_progress__";

export function createIdempotencyMiddleware(options: IdempotencyOptions): RequestHandler {
  const { store, prefix, logger, ttlSeconds } = options;

  return (req: Request, res: Response, next: NextFunction): void => {
    const rawKey = req.headers[IDEMPOTENCY_HEADER];
    if (typeof rawKey !== "string" || rawKey.trim().length < 8 || rawKey.length > 200) {
      next();
      return;
    }

    const key = `{${prefix}:idem}:${req.method}:${req.path}:${rawKey.trim()}`;
    req.idempotencyKey = rawKey.trim();

    void (async () => {
      try {
        if (!store.available) {
          logger.warn(
            { route: req.path },
            "idempotency key ignored: Redis unavailable; database constraints remain authoritative",
          );
          next();
          return;
        }

        const fingerprint = fingerprintOf(req);
        const stored = await store.get(key);

        if (stored && stored !== IN_PROGRESS) {
          const parsed = JSON.parse(stored) as StoredResponse;
          if (parsed.requestFingerprint !== fingerprint) {
            next(
              new AppError(
                "IDEMPOTENCY_KEY_REUSED",
                "This idempotency key was already used for a different request",
              ),
            );
            return;
          }
          res.setHeader("Idempotency-Replayed", "true");
          res.status(parsed.status).json(parsed.body);
          return;
        }

        if (stored === IN_PROGRESS) {
          res.setHeader("Retry-After", "2");
          next(
            new AppError(
              "CONFLICT",
              "An identical request is still being processed. Try again in a moment.",
              { details: { retryAfterSeconds: 2 } },
            ),
          );
          return;
        }

        const claimed = await store.setIfAbsent(key, IN_PROGRESS, ttlSeconds);
        if (!claimed) {
          res.setHeader("Retry-After", "2");
          next(
            new AppError("CONFLICT", "An identical request is already in progress.", {
              details: { retryAfterSeconds: 2 },
            }),
          );
          return;
        }

        const originalJson = res.json.bind(res);
        res.json = ((body: unknown) => {
          const status = res.statusCode;
          if (status < 500) {
            const payload: StoredResponse = {
              status,
              body,
              requestFingerprint: fingerprint,
            };
            void store
              .set(key, JSON.stringify(payload), ttlSeconds)
              .catch((error: unknown) =>
                logger.warn({ err: error }, "failed to persist idempotent response"),
              );
          } else {
            void store.del([key]).catch(() => undefined);
          }
          return originalJson(body);
        }) as Response["json"];

        next();
      } catch (error) {
        logger.error(
          { err: error, requestId: getRequestId(req) },
          "idempotency middleware failed; proceeding without replay protection",
        );
        next();
      }
    })();
  };
}

function fingerprintOf(req: Request): string {
  const body = req.body === undefined ? "" : JSON.stringify(req.body);
  const query = JSON.stringify(req.query ?? {});
  return `${req.method}|${req.path}|${query}|${body.length}|${hashString(body)}`;
}

function hashString(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}
