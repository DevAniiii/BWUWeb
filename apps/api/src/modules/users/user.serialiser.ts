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


type DateLike = Date | string | number | null | undefined;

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

export interface SerialisablePrincipal {
  readonly user: SerialisableUser;
  readonly studentProfile: SerialisableStudentProfile | null;
  readonly facultyProfile: SerialisableFacultyProfile | null;
  readonly permissions: readonly Permission[];
}

export interface AccountSerialisationOptions {
  readonly studentProfile?: SerialisableStudentProfile | null;
  readonly facultyProfile?: SerialisableFacultyProfile | null;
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

export function sessionPublicId(sessionId: string): string {
  return sha256Hex(`ams:session:${sessionId}`).slice(0, 24);
}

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

export { toUserRef };
