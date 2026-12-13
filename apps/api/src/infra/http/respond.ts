import type { Request, Response } from "express";

import {
  type ApiError,
  type ApiErrorResponse,
  type ApiSuccessResponse,
  type PaginationMeta,
} from "@ams/contracts";

/**
 * Response shaping.
 *
 * Two helpers and one hard rule: a handler never writes a raw document to the
 * response. Every payload is passed through a module-specific serialiser that maps
 * the database document onto the shared DTO shape. That is what keeps internal
 * field names, Mongoose internals and any column added later for internal use out
 * of the public API, and it is also the second line of defence against mass
 * assignment on the way back out.
 */

export interface SuccessMeta {
  readonly [key: string]: unknown;
}

export interface SendOptions {
  readonly status?: number;
  readonly meta?: SuccessMeta;
  /** Overrides `Cache-Control`; defaults to `no-store` for authenticated data. */
  readonly cacheControl?: string | null;
}

export function sendSuccess<T>(
  res: Response,
  data: T,
  options: SendOptions = {},
): void {
  const body: ApiSuccessResponse<T> = options.meta ? { data, meta: options.meta } : { data };
  const cacheControl = options.cacheControl ?? "no-store";
  if (cacheControl) res.setHeader("Cache-Control", cacheControl);
  res.status(options.status ?? 200).json(body);
}

export function sendPaginated<T>(
  res: Response,
  data: T[],
  pagination: PaginationMeta,
  meta: SuccessMeta = {},
): void {
  sendSuccess(res, data, { meta: { ...meta, pagination } });
}

export function sendCreated<T>(res: Response, data: T, meta?: SuccessMeta): void {
  sendSuccess(res, data, { status: 201, meta });
}

export function sendNoContent(res: Response): void {
  res.status(204).end();
}

/**
 * Builds the error envelope. `requestId` is always echoed so a user can quote it
 * and an operator can find the corresponding log line without guessing.
 */
export function buildErrorBody(error: ApiError): ApiErrorResponse {
  return { error };
}

/** Attaches the correlation id to a response even for requests that never reach a route. */
export function attachRequestId(res: Response, requestId: string): void {
  res.setHeader("x-request-id", requestId);
}

/** Reads the correlation id the current request is running under. */
export function requestIdOf(req: Request): string {
  return (req as Request & { requestId?: string }).requestId ?? "unknown";
}
