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
    primaryRole: { type: String, required: true, enum: USER_ROLES as unknown as string[] },

    status: {
      type: String,
      required: true,
      enum: ACCOUNT_STATUSES as unknown as string[],
      default: "invited",
    },
    statusReason: { type: String, default: null, maxlength: 300 },

    mustChangePassword: { type: Boolean, required: true, default: true },
    tokenVersion: { type: Number, required: true, default: 0, min: 0 },

    failedLoginAttempts: { type: Number, required: true, default: 0, min: 0 },
    lockedUntil: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    lastLoginIp: { type: String, default: null, maxlength: 64 },
    passwordChangedAt: { type: Date, default: null },

    permissionOverrides: { type: permissionOverridesSchema, required: true, default: () => ({}) },

    ...actorFields,
  },
  baseSchemaOptions,
);

userSchema.index({ email: 1 }, { unique: true, name: "uniq_email" });
userSchema.index({ roles: 1, status: 1 }, { name: "roles_status" });
userSchema.index({ status: 1, createdAt: -1 }, { name: "status_created" });
userSchema.index({ name: "text", email: "text" }, { name: "user_text", weights: { name: 10, email: 5 } });

userSchema.virtual("isActiveAccount").get(function (this: { status: string }) {
  return this.status === "active";
});

export type UserDocument = HydratedDocument<UserFields>;

export const UserModel = model<UserFields>("User", userSchema, COLLECTIONS.users);
