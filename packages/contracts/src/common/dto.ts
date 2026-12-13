import { z } from "zod";

import { objectIdSchema, instantSchema } from "./primitives.js";
import { recordStatusSchema } from "./enums.js";

/**
 * Base shapes reused by every resource DTO.
 *
 * DTOs are the *only* representation that crosses the network. Database
 * documents are never serialised directly: that would leak internal field names,
 * Mongoose internals and any field added later for internal use. Each module
 * therefore maps its documents onto these shapes explicitly, and every mutation
 * response is built from an allow-list rather than a spread of the request body
 * (which is also what protects against mass assignment).
 */

export const idSchema = z.object({ id: objectIdSchema });

/** Applied to every persisted resource. All instants are UTC ISO-8601. */
export const timestampsSchema = z.object({
  createdAt: instantSchema,
  updatedAt: instantSchema,
});

/**
 * Lifecycle metadata for academic records that are archived rather than deleted.
 * `archivedAt`/`archivedBy` are retained so an archived record remains auditable.
 */
export const lifecycleSchema = z.object({
  status: recordStatusSchema,
  archivedAt: instantSchema.nullable(),
  archivedBy: objectIdSchema.nullable(),
});

/** A compact user reference embedded in lists where a full profile is excessive. */
export const userRefSchema = z.object({
  id: objectIdSchema,
  name: z.string(),
  email: z.string().nullable(),
  photoUrl: z.string().nullable(),
});
export type UserRefDto = z.infer<typeof userRefSchema>;

/** A named entity reference embedded where only the label is needed. */
export const namedRefSchema = z.object({
  id: objectIdSchema,
  code: z.string(),
  name: z.string(),
});
export type NamedRefDto = z.infer<typeof namedRefSchema>;

export const namedRefOptionalSchema = namedRefSchema.nullable();

/**
 * `sortBy` values are always validated against a per-endpoint allow-list before
 * they reach a query builder. Free-form sort keys are a denial-of-service vector
 * because an unindexed sort forces an in-memory sort of the whole collection.
 */
export function sortFieldSchema<const T extends readonly [string, ...string[]]>(fields: T) {
  return z.enum(fields);
}
