import type { NextFunction, Request, RequestHandler, Response } from "express";

import { IDEMPOTENCY_HEADER, } from "@ams/contracts";

import type { KeyValueStore } from "../cache/store.js";
import type { Logger } from "../logger.js";
import { AppError } from "../errors/app-error.js";
import { getRequestId } from "./request-context.js";

/**
 * Idempotent mutations.
 *
 * The problem being solved is concrete: a faculty member submits a roster, the
 * connection drops before the response arrives, and they press the button again.
 * Without idempotency that either creates a second session or overwrites the first
 * with the same data — and in the second case they cannot tell whether their first
 * attempt was recorded.
 *
 * The client sends an `idempotency-key` header that is stable across retries of
 * one logical operation. The first request records its response; a replay of the
 * same key returns the recorded response without re-applying the change.
 *
 * Three details make this safe:
 *
 *  - The record is claimed with `SET NX` **before** the handler runs, so two
 *    concurrent retries cannot both execute. The loser receives `409` with a
 *    `retryAfterSeconds` hint rather than a duplicate write.
 *  - Records are short-lived (`idempotencyRetentionHours`, default 24 h). This is
 *    not a durable ledger and must not become one.
 *  - If Redis is unavailable the request proceeds **without** idempotency
 *    protection. That is the right call: the database's own unique constraints
 *    (one record per student per session, one result per student per assessment)
 *    are the authoritative guard against duplicates, so losing Redis degrades the
 *    error message, not the data.
 */

export interface IdempotencyOptions {
  readonly store: KeyValueStore;
  readonly prefix: string;
  readonly logger: Logger;
  readonly ttlSeconds: number;
}

interface StoredResponse {
  status: number;
  body: unknown;
  /** Hash of the request body, so a reused key with different data is rejected. */
  requestFingerprint: string;
}

const IN_PROGRESS = "__in_progress__";

export function createIdempotencyMiddleware(options: IdempotencyOptions): RequestHandler {
  const { store, prefix, logger, ttlSeconds } = options;

  return (req: Request, res: Response, next: NextFunction): void => {
    const rawKey = req.headers[IDEMPOTENCY_HEADER];
    if (typeof rawKey !== "string" || rawKey.trim().length < 8 || rawKey.length > 200) {
      // Not configured for this request; nothing to do.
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
          // Replay the original outcome verbatim; the work is not repeated.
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

        // Capture the response so a retry can be answered from the record.
        const originalJson = res.json.bind(res);
        res.json = ((body: unknown) => {
          const status = res.statusCode;
          // Only successful and client-visible outcomes are replayable. A 5xx is
          // recorded as a failure so the client's retry actually re-attempts.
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
        // Idempotency is a safety net, not a gate. A failure here must not block a
        // legitimate academic write.
        logger.error(
          { err: error, requestId: getRequestId(req) },
          "idempotency middleware failed; proceeding without replay protection",
        );
        next();
      }
    })();
  };
}

/**
 * A cheap, stable fingerprint of the parts of a request that determine its effect.
 * Used to detect a key being reused for a *different* operation, which is a client
 * bug that would otherwise silently return a wrong response.
 */
function fingerprintOf(req: Request): string {
  const body = req.body === undefined ? "" : JSON.stringify(req.body);
  const query = JSON.stringify(req.query ?? {});
  return `${req.method}|${req.path}|${query}|${body.length}|${hashString(body)}`;
}

/** FNV-1a: adequate for detecting accidental mismatch, not a security primitive. */
function hashString(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}
