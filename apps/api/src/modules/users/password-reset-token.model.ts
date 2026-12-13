import { Schema, model, type HydratedDocument, type InferSchemaType } from "mongoose";

import {
  COLLECTIONS,
  baseSchemaOptions,
  type TimestampFields,
  type Types,
} from "../../infra/db/schema-conventions.js";

/**
 * Single-use password-reset credentials.
 *
 * Only the SHA-256 digest of the token is persisted. A 256-bit random token has no
 * guessable structure, so a slow KDF (Argon2) would add latency without adding any
 * resistance — unlike a password, there is nothing to brute-force. Persisting the
 * digest means a database disclosure yields no usable reset links.
 *
 * Two details make single use enforceable rather than aspirational:
 *
 *  - Redemption is a `findOneAndUpdate` whose filter includes `usedAt: null`, so
 *    two concurrent redemptions of the same link cannot both succeed. A
 *    read-then-write would leave exactly that race open.
 *  - A TTL index removes expired rows, and every lookup also filters on
 *    `expiresAt`, because MongoDB's TTL monitor runs on a background sweep
 *    (nominally every 60 seconds) and an expired-but-not-yet-reaped row must still
 *    be rejected.
 */

export const PASSWORD_RESET_TOKEN_TTL_MINUTES = 30;

export interface PasswordResetTokenFields extends TimestampFields {
  userId: Types.ObjectId;
  /** Lowercase hex SHA-256 of the token. The token itself is never stored. */
  tokenHash: string;
  expiresAt: Date;
  /** Null while the token is redeemable; set once, atomically, on redemption. */
  usedAt: Date | null;
  requestedIp: string | null;
}

const passwordResetTokenSchema = new Schema<PasswordResetTokenFields>(
  {
    userId: { type: "ObjectId", ref: "User", required: true },
    /** Lowercase hex SHA-256 of the token. The token itself is never stored. */
    tokenHash: { type: String, required: true, maxlength: 64 },
    expiresAt: { type: Date, required: true },
    /** Null while the token is redeemable; set once, atomically, on redemption. */
    usedAt: { type: Date, default: null },
    requestedIp: { type: String, default: null, maxlength: 64 },
  },
  baseSchemaOptions,
);

passwordResetTokenSchema.index({ tokenHash: 1 }, { unique: true, name: "uniq_token_hash" });
passwordResetTokenSchema.index({ userId: 1, usedAt: 1 }, { name: "user_used" });
// TTL sweep; it is a housekeeping mechanism, never the expiry check itself.
passwordResetTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "ttl_expires_at" });

export type PasswordResetTokenDocument = HydratedDocument<
  InferSchemaType<typeof passwordResetTokenSchema>
>;

export const PasswordResetTokenModel = model<PasswordResetTokenFields>(
  "PasswordResetToken",
  passwordResetTokenSchema,
  COLLECTIONS.passwordResetTokens,
);
