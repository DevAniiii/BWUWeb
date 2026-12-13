import { Schema, model, type HydratedDocument, } from "mongoose";

import {
  ACCOUNT_STATUSES,
  USER_ROLES,
  type AccountStatus,
  type UserRole,
} from "@ams/contracts";

import {
  COLLECTIONS,
  actorFields,
  baseSchemaOptions,
  type ActorFields,
  type TimestampFields,
} from "../../infra/db/schema-conventions.js";

/**
 * The account collection.
 *
 * One collection holds every principal — student, faculty and administrator —
 * because they authenticate identically and because a person can legitimately hold
 * more than one role (a faculty member who is also a programme coordinator). Role
 * specific data lives in `student_profiles` / `faculty_profiles`, keyed by user id,
 * which keeps the authentication document small and free of academic detail.
 *
 * `passwordHash` is `select: false`, so it is absent from every query unless a
 * caller explicitly asks for it. That makes it impossible to leak a hash by
 * returning a document that happened to be loaded for another purpose.
 */

/**
 * Permission grants and revocations applied on top of the account's role bundle.
 * A revocation always wins, which is what allows one individual's capability to be
 * withdrawn without inventing a role for them.
 */
export interface PermissionOverridesFields {
  granted: string[];
  revoked: string[];
}

const permissionOverridesSchema = new Schema<PermissionOverridesFields>(
  {
    granted: { type: [String], required: true, default: [] },
    revoked: { type: [String], required: true, default: [] },
  },
  { _id: false, versionKey: false },
);

/**
 * The account document as persisted.
 *
 * Declared explicitly rather than inferred: `Schema` cannot infer a document type when
 * the definition spreads shared fragments, and the fallback is `{}` — at which point
 * every field access on a loaded account silently becomes `unknown` and the compiler
 * stops being able to help. See the note in `infra/db/schema-conventions.ts`.
 */
export interface UserFields extends ActorFields, TimestampFields {
  email: string;
  passwordHash: string | null;
  name: string;
  roles: UserRole[];
  primaryRole: UserRole;
  status: AccountStatus;
  statusReason: string | null;
  mustChangePassword: boolean;
  tokenVersion: number;
  failedLoginAttempts: number;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
  lastLoginIp: string | null;
  passwordChangedAt: Date | null;
  permissionOverrides: PermissionOverridesFields;
}

const userSchema = new Schema<UserFields>(
  {
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
    },
    /** Null only for accounts created by bulk import before a password is issued. */
    passwordHash: { type: String, required: false, default: null, select: false },
    name: { type: String, required: true, trim: true, maxlength: 120 },

    roles: {
      type: [String],
      required: true,
      enum: USER_ROLES as unknown as string[],
      validate: {
        validator: (value: string[]) => Array.isArray(value) && value.length > 0,
        message: "An account must have at least one role",
      },
    },
    /**
     * The role whose portal the account lands in. Stored rather than derived so an
     * administrator holding `student` and `admin` can be pinned to one experience
     * without an implicit precedence rule.
     */
    primaryRole: { type: String, required: true, enum: USER_ROLES as unknown as string[] },

    status: {
      type: String,
      required: true,
      enum: ACCOUNT_STATUSES as unknown as string[],
      default: "invited",
    },
    statusReason: { type: String, default: null, maxlength: 300 },

    mustChangePassword: { type: Boolean, required: true, default: true },
    /**
     * Incremented on password change, role change, suspension or an explicit
     * "sign out everywhere". Every session carries the version it was issued under,
     * so a bump invalidates all of them without enumerating session keys.
     */
    tokenVersion: { type: Number, required: true, default: 0, min: 0 },

    failedLoginAttempts: { type: Number, required: true, default: 0, min: 0 },
    lockedUntil: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    lastLoginIp: { type: String, default: null, maxlength: 64 },
    passwordChangedAt: { type: Date, default: null },

    /** Per-account additions and removals on top of the role's permission bundle. */
    permissionOverrides: { type: permissionOverridesSchema, required: true, default: () => ({}) },

    ...actorFields,
  },
  baseSchemaOptions,
);

/**
 * Indexes.
 *
 * `email` is the sign-in identifier and must be unique — the database, not the
 * application, is the final guarantee that two accounts cannot share an address.
 * `roles` and `status` are multikey/equality filters used by every administrator
 * list screen. The compound `status + roles` index serves the common
 * "active faculty" query without a second lookup.
 */
userSchema.index({ email: 1 }, { unique: true, name: "uniq_email" });
userSchema.index({ roles: 1, status: 1 }, { name: "roles_status" });
userSchema.index({ status: 1, createdAt: -1 }, { name: "status_created" });
userSchema.index({ name: "text", email: "text" }, { name: "user_text", weights: { name: 10, email: 5 } });

userSchema.virtual("isActiveAccount").get(function (this: { status: string }) {
  return this.status === "active";
});

export type UserDocument = HydratedDocument<UserFields>;

export const UserModel = model<UserFields>("User", userSchema, COLLECTIONS.users);
