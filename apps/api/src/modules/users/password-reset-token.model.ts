import { Schema, model, type HydratedDocument, type InferSchemaType } from "mongoose";

import {
  COLLECTIONS,
  baseSchemaOptions,
  type TimestampFields,
  type Types,
} from "../../infra/db/schema-conventions.js";


export const PASSWORD_RESET_TOKEN_TTL_MINUTES = 30;

export interface PasswordResetTokenFields extends TimestampFields {
  userId: Types.ObjectId;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  requestedIp: string | null;
}

const passwordResetTokenSchema = new Schema<PasswordResetTokenFields>(
  {
    userId: { type: "ObjectId", ref: "User", required: true },
    tokenHash: { type: String, required: true, maxlength: 64 },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
    requestedIp: { type: String, default: null, maxlength: 64 },
  },
  baseSchemaOptions,
);

passwordResetTokenSchema.index({ tokenHash: 1 }, { unique: true, name: "uniq_token_hash" });
passwordResetTokenSchema.index({ userId: 1, usedAt: 1 }, { name: "user_used" });
passwordResetTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "ttl_expires_at" });

export type PasswordResetTokenDocument = HydratedDocument<
  InferSchemaType<typeof passwordResetTokenSchema>
>;

export const PasswordResetTokenModel = model<PasswordResetTokenFields>(
  "PasswordResetToken",
  passwordResetTokenSchema,
  COLLECTIONS.passwordResetTokens,
);
