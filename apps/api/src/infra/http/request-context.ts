import { randomUUID } from "node:crypto";

import type { NextFunction, Request, Response } from "express";

import { REQUEST_ID_HEADER } from "@ams/contracts";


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

export function getRequestId(req: Request): string {
  return (req as Request & { requestId?: string }).requestId ?? "unknown";
}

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
