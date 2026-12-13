import type { Types } from "mongoose";

import {
  ACCOUNT_STATUSES,
  USER_ROLES,
  isPermission,
  type AccountDto,
  type AccountStatus,
  type AuthSessionDto,
  type FacultyProfileDto,
  type NamedRefDto,
  type Permission,

  type SessionUserDto,
  type StudentProfileDto,
  type UserRole,
} from "@ams/contracts";

import { sha256Hex } from "../../infra/crypto/tokens.js";
import {
  requireIso,
  toId,
  toIso,
  toNamedRef,
  toUserRef,
} from "../../infra/serialisation.js";
import type { SessionRecord } from "../../infra/session/session-store.js";

/**
 * Document → DTO conversion for the account and profile collections.
 *
 * Two rules hold for every function here, and both are security controls rather
 * than style:
 *
 *  1. **Nothing is spread.** Every field is named explicitly, so a column added to
 *     a schema later — an internal note, a hash, a reset marker — cannot reach the
 *     network by accident. `passwordHash` is `select: false` on the model, but
 *     relying on that alone would be a single point of failure.
 *  2. **Values are coerced, not cast.** A status read from an older document is
 *     validated against the shared enum before it is put in a DTO. Returning an
 *     off-catalogue status would make a Zod-validated client reject the whole
 *     payload.
 *
 * The input types are structural rather than Mongoose document types so that both
 * a hydrated document and a projected `lean()` result can be serialised — list
 * endpoints use projections and must not have to hydrate a full document.
 */

type DateLike = Date | string | number | null | undefined;

/**
 * The account document as this module actually writes it.
 *
 * `user.model.ts` is a frozen contract owned by the composition root and derives
 * its document type with `InferSchemaType` through the shared, widened
 * `SchemaOptions`. That inference collapses to `{}` (the same defect is visible in
 * the academic models), which means the model's declared type has no fields even
 * though the runtime schema has all of them. Rather than modify a file this module
 * does not own, the shape is restated here and the model is narrowed to it once, in
 * `users.service.ts`. If the two ever disagree, the write paths here stop
 * type-checking — which is exactly the alarm we want.
 */
export interface UserRecord {
  _id: Types.ObjectId;
  email: string;
  passwordHash?: string | null;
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
  permissionOverrides: { granted: Permission[]; revoked: Permission[] };
  createdBy: Types.ObjectId | null;
  updatedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SerialisableUser {
  readonly _id?: unknown;
  readonly email?: string | null;
  readonly name?: string | null;
  readonly roles?: readonly string[] | null;
  readonly primaryRole?: string | null;
  readonly status?: string | null;
  readonly mustChangePassword?: boolean | null;
  readonly permissionOverrides?: {
    readonly granted?: readonly string[] | null;
    readonly revoked?: readonly string[] | null;
  } | null;
  readonly lastLoginAt?: DateLike;
  readonly failedLoginAttempts?: number | null;
  readonly lockedUntil?: DateLike;
  readonly createdAt?: DateLike;
  readonly updatedAt?: DateLike;
}

export interface SerialisableStudentProfile {
  readonly _id?: unknown;
  readonly userId?: unknown;
  readonly enrollmentNumber?: string | null;
  readonly fullName?: string | null;
  readonly email?: string | null;
  readonly phone?: string | null;
  readonly dateOfBirth?: DateLike;
  readonly guardianName?: string | null;
  readonly guardianPhone?: string | null;
  readonly photoUrl?: string | null;
  readonly admissionYear?: number | null;
  readonly departmentId?: unknown;
  readonly programmeId?: unknown;
  readonly batchId?: unknown;
  readonly sectionId?: unknown;
  readonly status?: string | null;
  readonly createdAt?: DateLike;
  readonly updatedAt?: DateLike;
}

export interface SerialisableFacultyProfile {
  readonly _id?: unknown;
  readonly userId?: unknown;
  readonly employeeCode?: string | null;
  readonly fullName?: string | null;
  readonly email?: string | null;
  readonly phone?: string | null;
  readonly designation?: string | null;
  readonly joiningDate?: DateLike;
  readonly photoUrl?: string | null;
  readonly departmentId?: unknown;
  readonly status?: string | null;
  readonly createdAt?: DateLike;
  readonly updatedAt?: DateLike;
}

/** The resolved principal returned by `usersService.loadPrincipal`. */
export interface SerialisablePrincipal {
  readonly user: SerialisableUser;
  readonly studentProfile: SerialisableStudentProfile | null;
  readonly facultyProfile: SerialisableFacultyProfile | null;
  readonly permissions: readonly Permission[];
}

export interface AccountSerialisationOptions {
  readonly studentProfile?: SerialisableStudentProfile | null;
  readonly facultyProfile?: SerialisableFacultyProfile | null;
  /** The effective permission set, already resolved by the service. */
  readonly permissions: readonly Permission[];
}

export interface SessionUserExtras {
  readonly departmentName?: string | null;
  readonly programmeName?: string | null;
  readonly sectionName?: string | null;
}

const ACCOUNT_STATUS_SET = new Set<string>(ACCOUNT_STATUSES);
const USER_ROLE_SET = new Set<string>(USER_ROLES);
const STUDENT_PROFILE_STATUS_SET = new Set<string>([
  "active",
  "graduated",
  "withdrawn",
  "archived",
]);
const FACULTY_PROFILE_STATUS_SET = new Set<string>(["active", "archived"]);

/** Coerces a stored status onto the shared enum, falling back to the safe default. */
export function asAccountStatus(value: unknown): AccountStatus {
  return ACCOUNT_STATUS_SET.has(String(value)) ? (value as AccountStatus) : "invited";
}

function asStudentStatus(value: unknown): StudentProfileDto["status"] {
  return STUDENT_PROFILE_STATUS_SET.has(String(value))
    ? (value as StudentProfileDto["status"])
    : "archived";
}

function asFacultyStatus(value: unknown): FacultyProfileDto["status"] {
  return FACULTY_PROFILE_STATUS_SET.has(String(value))
    ? (value as FacultyProfileDto["status"])
    : "archived";
}

/**
 * The role list is never empty in a valid account, but the DTO contract requires at
 * least one role, so an account whose roles were corrupted falls back to its
 * primary role (or `student`) rather than producing a payload the client rejects.
 */
function asUserRoles(values: unknown, primaryRole: string | null | undefined): UserRole[] {
  const roles = Array.isArray(values)
    ? values.filter((value): value is UserRole => USER_ROLE_SET.has(String(value)))
    : [];
  if (roles.length > 0) return [...new Set(roles)];
  const fallback = USER_ROLE_SET.has(String(primaryRole)) ? (primaryRole as UserRole) : "student";
  return [fallback];
}

function asPrimaryRole(value: unknown, roles: readonly UserRole[]): UserRole {
  if (USER_ROLE_SET.has(String(value))) return value as UserRole;
  return roles[0] ?? "student";
}

function toPermissionList(values: unknown): Permission[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const result: Permission[] = [];
  for (const value of values) {
    const key = String(value);
    if (isPermission(key) && !seen.has(key)) {
      seen.add(key);
      result.push(key);
    }
  }
  return result;
}

/**
 * A named reference, or null when the reference was not populated.
 *
 * `toNamedRef` will happily build a placeholder from a bare ObjectId, which would
 * render as an empty label in the UI. A reference that was only stored as an id is
 * reported as absent instead, so the client can request the detail record.
 */
function toNamedRefOrNull(value: unknown): NamedRefDto | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as { code?: unknown; name?: unknown; title?: unknown };
  const labelled =
    typeof candidate.code === "string" ||
    typeof candidate.name === "string" ||
    typeof candidate.title === "string";
  return labelled ? toNamedRef(value) : null;
}

function toNullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function toNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function toCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

export function toStudentProfileDto(profile: SerialisableStudentProfile): StudentProfileDto {
  return {
    id: toId(profile._id),
    enrollmentNumber: profile.enrollmentNumber ?? "",
    fullName: profile.fullName ?? "",
    email: toNullableString(profile.email),
    phone: toNullableString(profile.phone),
    dateOfBirth: toIso(profile.dateOfBirth)?.slice(0, 10) ?? null,
    guardianName: toNullableString(profile.guardianName),
    guardianPhone: toNullableString(profile.guardianPhone),
    photoUrl: toNullableString(profile.photoUrl),
    admissionYear: toNullableNumber(profile.admissionYear),
    programme: toNamedRefOrNull(profile.programmeId),
    batch: toNamedRefOrNull(profile.batchId),
    section: toNamedRefOrNull(profile.sectionId),
    status: asStudentStatus(profile.status),
    timestamps: {
      createdAt: requireIso(profile.createdAt),
      updatedAt: requireIso(profile.updatedAt),
    },
  };
}

export function toFacultyProfileDto(profile: SerialisableFacultyProfile): FacultyProfileDto {
  return {
    id: toId(profile._id),
    employeeCode: profile.employeeCode ?? "",
    fullName: profile.fullName ?? "",
    email: toNullableString(profile.email),
    phone: toNullableString(profile.phone),
    designation: toNullableString(profile.designation),
    joiningDate: toIso(profile.joiningDate)?.slice(0, 10) ?? null,
    photoUrl: toNullableString(profile.photoUrl),
    department: toNamedRefOrNull(profile.departmentId),
    status: asFacultyStatus(profile.status),
    timestamps: {
      createdAt: requireIso(profile.createdAt),
      updatedAt: requireIso(profile.updatedAt),
    },
  };
}

export function toAccountDto(
  user: SerialisableUser,
  options: AccountSerialisationOptions,
): AccountDto {
  const roles = asUserRoles(user.roles, user.primaryRole);
  // Typed against the DTO contract rather than the loose input shape, so the
  // serialiser cannot emit an override list the shared schema would reject.
  const overrides: AccountDto["permissionOverrides"] = {
    granted: toPermissionList(user.permissionOverrides?.granted),
    revoked: toPermissionList(user.permissionOverrides?.revoked),
  };

  return {
    id: toId(user._id),
    email: toNullableString(user.email),
    name: user.name ?? "",
    roles,
    permissions: toPermissionList(options.permissions),
    permissionOverrides: overrides,
    status: asAccountStatus(user.status),
    mustChangePassword: user.mustChangePassword === true,
    lastLoginAt: toIso(user.lastLoginAt),
    failedLoginAttempts: toCount(user.failedLoginAttempts),
    lockedUntil: toIso(user.lockedUntil),
    createdAt: requireIso(user.createdAt),
    updatedAt: requireIso(user.updatedAt),
    student: options.studentProfile ? toStudentProfileDto(options.studentProfile) : null,
    faculty: options.facultyProfile ? toFacultyProfileDto(options.facultyProfile) : null,
  };
}

/**
 * The principal as the client sees it.
 *
 * Names of the academic containers (department, programme, section) are taken from
 * the populated reference when it is available, and only then from `extras`. That
 * order matters: a caller cannot accidentally override what the database says.
 */
export function toSessionUserDto(
  principal: SerialisablePrincipal,
  extras: SessionUserExtras = {},
): SessionUserDto {
  const { user, studentProfile, facultyProfile } = principal;
  const roles = asUserRoles(user.roles, user.primaryRole);

  const programmeName =
    toNamedRefOrNull(studentProfile?.programmeId)?.name ||
    extras.programmeName ||
    null;
  const sectionName =
    toNamedRefOrNull(studentProfile?.sectionId)?.name ||
    extras.sectionName ||
    null;
  const departmentName =
    toNamedRefOrNull(facultyProfile?.departmentId)?.name ||
    toNamedRefOrNull(studentProfile?.departmentId)?.name ||
    extras.departmentName ||
    null;

  return {
    id: toId(user._id),
    email: toNullableString(user.email),
    name: user.name ?? "",
    roles,
    primaryRole: asPrimaryRole(user.primaryRole, roles),
    permissions: toPermissionList(principal.permissions),
    status: asAccountStatus(user.status),
    mustChangePassword: user.mustChangePassword === true,
    photoUrl: toNullableString(studentProfile?.photoUrl ?? facultyProfile?.photoUrl),
    enrollmentNumber: toNullableString(studentProfile?.enrollmentNumber),
    employeeCode: toNullableString(facultyProfile?.employeeCode),
    departmentName: departmentName || null,
    programmeName: programmeName || null,
    sectionName: sectionName || null,
    lastLoginAt: toIso(user.lastLoginAt),
  };
}

/**
 * A stable public identifier for one session.
 *
 * `authSessionDtoSchema.id` is an ObjectId-shaped string, which a raw session id is
 * not: session identifiers are 256-bit base64url secrets and must never be returned
 * to a client, logged, or used as a handle in a URL. The public id is therefore a
 * truncated SHA-256 of the real id — 96 bits, which is far beyond any collision
 * concern within one account's session list and reveals nothing about the secret.
 * The service resolves a public id back to a session by hashing the account's own
 * live sessions, so a public id is only ever meaningful for its owning account.
 */
export function sessionPublicId(sessionId: string): string {
  return sha256Hex(`ams:session:${sessionId}`).slice(0, 24);
}

/** One live session, as listed on the account's security page. */
export function toAuthSessionDto(record: SessionRecord, currentSessionId?: string): AuthSessionDto {
  return {
    id: sessionPublicId(record.id),
    createdAt: requireIso(record.createdAt),
    lastSeenAt: requireIso(record.lastSeenAt),
    expiresAt: requireIso(record.expiresAt),
    ipAddress: toNullableString(record.ipAddress),
    userAgent: toNullableString(record.userAgent),
    current: currentSessionId !== undefined && currentSessionId === record.id,
  };
}

/** Exported for modules that embed a compact user reference in a list payload. */
export { toUserRef };
