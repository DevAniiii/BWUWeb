import type { Request, Response } from "express";

import {
  type ApiError,
  type ApiErrorResponse,
  type ApiSuccessResponse,
  type PaginationMeta,
} from "@ams/contracts";


export interface SuccessMeta {
  readonly [key: string]: unknown;
}

export interface SendOptions {
  readonly status?: number;
  readonly meta?: SuccessMeta;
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

export function buildErrorBody(error: ApiError): ApiErrorResponse {
  return { error };
}

export function attachRequestId(res: Response, requestId: string): void {
  res.setHeader("x-request-id", requestId);
}

export function requestIdOf(req: Request): string {
  return (req as Request & { requestId?: string }).requestId ?? "unknown";
}
