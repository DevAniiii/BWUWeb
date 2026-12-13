import type { NextFunction, Request, RequestHandler, Response } from "express";
import { z, type ZodType } from "zod";

import { validationError } from "../errors/app-error.js";

/**
 * Request validation.
 *
 * Every handler reads its input from `req.validated`, which is populated only by a
 * Zod schema. That is the primary defence against mass assignment: the parsed
 * value contains exactly the fields the schema declares, so an extra field in the
 * request body — `{"role":"admin"}`, `{"permissions":[...]}` — is not rejected by a
 * blocklist but simply never exists in the object the service receives.
 *
 * Zod `.strict()` is not used everywhere because unknown-key rejection produces
 * worse client errors than silent removal for optional metadata; instead the
 * contract schemas declare exactly the writable fields, and services write only
 * those fields.
 */

export type ValidatedSource = "body" | "query" | "params";

export interface ValidationOptions {
  /**
   * When true, unknown keys in the body cause a validation failure rather than
   * being stripped. Used for endpoints where a typo would be silently ignored and
   * the caller would believe their change was applied.
   */
  readonly strict?: boolean;
}

function issuesFromZod(error: { issues: ReadonlyArray<{ path: PropertyKey[]; code: string; message: string }> }) {
  return error.issues.map((issue) => ({
    path: issue.path.map((segment) => String(segment)).join(".") || "_root",
    code: issue.code,
    message: issue.message,
  }));
}

/**
 * Express's simple query parser turns `?status=a&status=b` into an array. A list
 * schema expects a scalar, so a single-element array is unwrapped and a
 * multi-element array is left alone (and will fail validation, which is correct:
 * the caller sent something the endpoint does not accept).
 */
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

    // `strict` is expressed by re-parsing against a strict variant, which keeps the
    // contract schemas free of presentation concerns.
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

/** Typed accessors that fail loudly if a route forgot its validator. */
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

/** Path parameter schema shared by every by-id route. */
export const idParamSchema = z.object({
  id: z.string().regex(/^[0-9a-fA-F]{24}$/, "Not a valid identifier"),
});

/** Body schema for routes that take no body but must still reject one. */
export const emptyBodySchema = z.object({}).strict();
