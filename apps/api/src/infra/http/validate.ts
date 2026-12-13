import type { NextFunction, Request, RequestHandler, Response } from "express";
import { z, type ZodType } from "zod";

import { validationError } from "../errors/app-error.js";


export type ValidatedSource = "body" | "query" | "params";

export interface ValidationOptions {
  readonly strict?: boolean;
}

function issuesFromZod(error: { issues: ReadonlyArray<{ path: PropertyKey[]; code: string; message: string }> }) {
  return error.issues.map((issue) => ({
    path: issue.path.map((segment) => String(segment)).join(".") || "_root",
    code: issue.code,
    message: issue.message,
  }));
}

function normaliseQueryValue(value: unknown): unknown {
  if (Array.isArray(value) && value.length === 1) return value[0];
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      output[key] = normaliseQueryValue(entry);
    }
    return output;
  }
  return value;
}

export function validate<T>(
  source: ValidatedSource,
  schema: ZodType<T>,
  options: ValidationOptions = {},
): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const raw =
      source === "body" ? req.body : source === "query" ? normaliseQueryValue(req.query) : req.params;

    const effectiveSchema =
      options.strict && typeof schema === "object" && schema !== null && "strict" in schema
        ? (schema as unknown as { strict: () => ZodType<T> }).strict()
        : schema;

    const result = effectiveSchema.safeParse(raw);
    if (!result.success) {
      next(
        validationError(
          source === "query"
            ? "Some filters are not valid"
            : source === "params"
              ? "The request path is not valid"
              : "Some values in the request are not valid",
          issuesFromZod(result.error),
        ),
      );
      return;
    }

    req.validated = { ...(req.validated ?? {}), [source]: result.data };
    next();
  };
}

export const validateBody = <T>(schema: ZodType<T>, options?: ValidationOptions): RequestHandler =>
  validate("body", schema, options);

export const validateQuery = <T>(schema: ZodType<T>, options?: ValidationOptions): RequestHandler =>
  validate("query", schema, options);

export const validateParams = <T>(schema: ZodType<T>, options?: ValidationOptions): RequestHandler =>
  validate("params", schema, options);

export function bodyOf<T>(req: Request): T {
  if (req.validated?.body === undefined) {
    throw new Error("Route is missing validateBody; request body was never validated");
  }
  return req.validated.body as T;
}

export function queryOf<T>(req: Request): T {
  if (req.validated?.query === undefined) {
    throw new Error("Route is missing validateQuery; query was never validated");
  }
  return req.validated.query as T;
}

export function paramsOf<T>(req: Request): T {
  if (req.validated?.params === undefined) {
    throw new Error("Route is missing validateParams; path parameters were never validated");
  }
  return req.validated.params as T;
}

export const idParamSchema = z.object({
  id: z.string().regex(/^[0-9a-fA-F]{24}$/, "Not a valid identifier"),
});

export const emptyBodySchema = z.object({}).strict();
