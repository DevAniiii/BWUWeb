import { randomUUID } from "node:crypto";

import type { NextFunction, Request, Response } from "express";

import { REQUEST_ID_HEADER } from "@ams/contracts";

/**
 * Request correlation.
 *
 * Every request gets an identifier that appears in the response header, in every
 * log line it produces, in audit entries it writes and in any error it returns.
 * That single thread is what makes an incident debuggable: a user reports an error
 * with the id from the screen, and the operator can retrieve the exact sequence of
 * operations, including which cache keys were consulted and which database writes
 * committed.
 *
 * A client-supplied `x-request-id` is honoured when it is present, because that is
 * what allows a trace to survive a reverse proxy or a browser retry, but it is
 * sanitised and length-bounded first — it is attacker-controlled input that ends
 * up in logs.
 */

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._~-]{8,128}$/;

export function sanitiseRequestId(candidate: unknown): string | null {
  if (typeof candidate !== "string") return null;
  const trimmed = candidate.trim();
  if (!REQUEST_ID_PATTERN.test(trimmed)) return null;
  return trimmed;
}

export function requestIdMiddleware() {
  return (req: Request, res: Response, next: NextFunction): void => {
    const incoming = sanitiseRequestId(req.headers[REQUEST_ID_HEADER]);
    const requestId = incoming ?? randomUUID();
    (req as Request & { requestId: string }).requestId = requestId;
    res.setHeader(REQUEST_ID_HEADER, requestId);
    next();
  };
}

/** Reads the correlation id, falling back for requests that predate the middleware. */
export function getRequestId(req: Request): string {
  return (req as Request & { requestId?: string }).requestId ?? "unknown";
}

/**
 * Server-timing header.
 *
 * A compact, standards-based way to surface where a slow request spent its time
 * without shipping traces everywhere. Durations are in milliseconds.
 */
export function serverTimingMiddleware() {
  return (_req: Request, res: Response, next: NextFunction): void => {
    const startedAt = process.hrtime.bigint();
    const originalWriteHead = res.writeHead.bind(res) as Response["writeHead"];
    res.writeHead = ((...args: Parameters<Response["writeHead"]>) => {
      const totalMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      const existing = res.getHeader("Server-Timing");
      const value = `total;dur=${totalMs.toFixed(1)}`;
      res.setHeader("Server-Timing", existing ? `${String(existing)}, ${value}` : value);
      return originalWriteHead(...args);
    }) as Response["writeHead"];
    next();
  };
}

/**
 * Hard request timeout.
 *
 * Express has no built-in deadline, so a handler waiting on an unresponsive
 * dependency would hold the socket until the client gives up. The timer is cleared
 * as soon as the response finishes; the handler is not force-cancelled, but the
 * client receives a definitive 503 instead of hanging, and the slow operation is
 * logged so it can be investigated.
 */
export function requestTimeoutMiddleware(timeoutMs: number, onTimeout: (req: Request) => void) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const timer = setTimeout(() => {
      if (res.headersSent) return;
      onTimeout(req);
      res.status(503).json({
        error: {
          code: "SERVICE_DEGRADED",
          message: "The request took too long to process. Try again.",
          requestId: getRequestId(req),
        },
      });
    }, timeoutMs);
    timer.unref?.();

    const clear = (): void => clearTimeout(timer);
    res.on("finish", clear);
    res.on("close", clear);
    next();
  };
}
