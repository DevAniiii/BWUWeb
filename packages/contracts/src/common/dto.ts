import { z } from "zod";

import { objectIdSchema, instantSchema } from "./primitives.js";
import { recordStatusSchema } from "./enums.js";


export const idSchema = z.object({ id: objectIdSchema });

export const timestampsSchema = z.object({
  createdAt: instantSchema,
  updatedAt: instantSchema,
});

export const lifecycleSchema = z.object({
  status: recordStatusSchema,
  archivedAt: instantSchema.nullable(),
  archivedBy: objectIdSchema.nullable(),
});

export const userRefSchema = z.object({
  id: objectIdSchema,
  name: z.string(),
  email: z.string().nullable(),
  photoUrl: z.string().nullable(),
});
export type UserRefDto = z.infer<typeof userRefSchema>;

export const namedRefSchema = z.object({
  id: objectIdSchema,
  code: z.string(),
  name: z.string(),
});
export type NamedRefDto = z.infer<typeof namedRefSchema>;

export const namedRefOptionalSchema = namedRefSchema.nullable();

export function sortFieldSchema<const T extends readonly [string, ...string[]]>(fields: T) {
  return z.enum(fields);
}
