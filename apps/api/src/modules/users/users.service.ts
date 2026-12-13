import mongoose, {
  Types,
  type ClientSession,
  type QueryFilter,
  type HydratedDocument,
  type Model,
} from "mongoose";

import {
  isPermission,
  resolvePermissions,
  normaliseSearchTerm,
  type ChangeEmailRequest,
  type CreateFacultyRequest,
  type CreateStudentRequest,
  type ListAccountsQuery,
  type ListFacultyQuery,
  type ListStudentsQuery,
  type Permission,
  type UpdateFacultyRequest,
  type UpdateOwnProfileRequest,
  type UpdateStudentRequest,
  type UserRole,
} from "@ams/contracts";

import { createPasswordHasher, type PasswordHasher } from "../../infra/crypto/password.js";
import { generateTemporaryPassword } from "../../infra/crypto/tokens.js";
import {
  dependencyUnavailable,
  duplicateRecord,
  notFound,
  referentialIntegrity,
  validationError,
} from "../../infra/errors/app-error.js";
import { withTransaction } from "../../infra/mongo.js";
import type { Deps } from "../module-deps.js";
import { diffFields } from "../audit/audit.service.js";
import {
  FacultyProfileModel,
  type FacultyProfileDocument,
  type FacultyProfileFields,
  } from "./faculty-profile.model.js";
import {
  StudentProfileModel,
  type StudentProfileDocument,
  type StudentProfileFields,
  } from "./student-profile.model.js";
import { UserModel } from "./user.model.js";
import type { UserRecord } from "./user.serialiser.js";


export interface UsersServiceOptions {
  readonly passwordHasher?: PasswordHasher;
}

export interface UserLookup {
  readonly user: AccountDocument;
  readonly studentProfile: StudentProfileDocument | null;
  readonly facultyProfile: FacultyProfileDocument | null;
}

export interface PrincipalSnapshot extends UserLookup {
  readonly permissions: Permission[];
}

export interface CreatedAccount {
  readonly user: AccountDocument;
  readonly studentProfile: StudentProfileDocument | null;
  readonly facultyProfile: FacultyProfileDocument | null;
  readonly temporaryPassword: string | null;
}

export interface ResetPasswordOutcome {
  readonly user: AccountDocument;
  readonly temporaryPassword: string | null;
}

export interface CreateStudentOptions {
  readonly enrolOfferingIds?: readonly string[];
}

export interface Paginated<T> {
  readonly items: T[];
  readonly total: number;
}

export interface UsersService {
  findById(id: string): Promise<AccountDocument | null>;
  findByEmail(email: string): Promise<AccountDocument | null>;
  findByIdentifier(identifier: string): Promise<UserLookup | null>;
  loadPrincipal(userId: string): Promise<PrincipalSnapshot | null>;
  permissionsFor(user: AccountDocument): Promise<Permission[]>;

  createStudent(
    input: CreateStudentRequest,
    actorUserId: string,
    options?: CreateStudentOptions,
  ): Promise<CreatedAccount>;
  createFaculty(input: CreateFacultyRequest, actorUserId: string): Promise<CreatedAccount>;

  updateStudent(id: string, input: UpdateStudentRequest, actorUserId: string): Promise<StudentProfileDocument>;
  updateFaculty(id: string, input: UpdateFacultyRequest, actorUserId: string): Promise<FacultyProfileDocument>;

  updateAccountStatus(
    userId: string,
    input: { status: string; reason?: string },
    actorUserId: string,
  ): Promise<AccountDocument>;
  updateAccountPermissions(
    userId: string,
    overrides: { granted?: readonly string[]; revoked?: readonly string[] },
    actorUserId: string,
  ): Promise<AccountDocument>;
  resetPasswordByAdmin(
    userId: string,
    input: { newPassword?: string; requirePasswordChange: boolean },
    actorUserId: string,
  ): Promise<ResetPasswordOutcome>;

  getStudentById(id: string): Promise<StudentProfileDocument>;
  getFacultyById(id: string): Promise<FacultyProfileDocument>;

  listStudents(query: ListStudentsQuery): Promise<Paginated<StudentProfileDocument>>;
  listFaculty(query: ListFacultyQuery): Promise<Paginated<FacultyProfileDocument>>;
  listAccounts(query: ListAccountsQuery): Promise<Paginated<PrincipalSnapshot>>;

  updateOwnProfile(
    userId: string,
    input: UpdateOwnProfileRequest,
  ): Promise<StudentProfileDocument | FacultyProfileDocument>;
  changeOwnEmail(userId: string, input: ChangeEmailRequest): Promise<AccountDocument>;
}


export const AccountsModel = UserModel as unknown as Model<UserRecord>;
type AccountDocument = HydratedDocument<UserRecord>;

type StudentProfileFilter = QueryFilter<StudentProfileFields>;
type FacultyProfileFilter = QueryFilter<FacultyProfileFields>;
type UserFilter = QueryFilter<UserRecord>;

const STUDENT_PROJECTION =
  "enrollmentNumber fullName email phone dateOfBirth guardianName guardianPhone photoUrl " +
  "admissionYear departmentId programmeId batchId sectionId status createdAt updatedAt";
const FACULTY_PROJECTION =
  "employeeCode fullName email phone designation joiningDate photoUrl departmentId status " +
  "createdAt updatedAt";
const USER_PROJECTION =
  "email name roles primaryRole status mustChangePassword permissionOverrides lastLoginAt " +
  "failedLoginAttempts lockedUntil createdAt updatedAt";

interface PopulateSpec {
  readonly path: string;
  readonly select: string;
  readonly model: string;
}

const STUDENT_POPULATE: readonly PopulateSpec[] = [
  { path: "programmeId", select: "code name", model: "Programme" },
  { path: "batchId", select: "code name", model: "Batch" },
  { path: "sectionId", select: "code name", model: "Section" },
  { path: "departmentId", select: "code name", model: "Department" },
];

const FACULTY_POPULATE: readonly PopulateSpec[] = [
  { path: "departmentId", select: "code name", model: "Department" },
];

const ACCOUNT_SORT_FIELDS = new Set([
  "createdAt",
  "updatedAt",
  "name",
  "email",
  "status",
  "lastLoginAt",
]);

export function createUsersService(deps: Deps, options: UsersServiceOptions = {}): UsersService {
  const hasher = options.passwordHasher ?? createPasswordHasher(deps.env);


  function isObjectId(value: string): boolean {
    return Types.ObjectId.isValid(value);
  }

  function isModelRegistered(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(mongoose.models, name);
  }

  function requireModel<T = Record<string, unknown>>(name: string): Model<T> {
    if (!isModelRegistered(name)) {
      throw dependencyUnavailable(`${name} model`);
    }
    return mongoose.model<T>(name);
  }

  function withPopulate<TQuery extends { populate(spec: { path: string; select?: string }): unknown }>(
    query: TQuery,
    specs: readonly PopulateSpec[],
  ): TQuery {
    for (const spec of specs) {
      if (isModelRegistered(spec.model)) {
        query.populate({ path: spec.path, select: spec.select });
      }
    }
    return query;
  }

  function parseCalendarDate(value: string | null | undefined): Date | null {
    if (!value) return null;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function normaliseNullable(value: string | null | undefined): string | null {
    if (value === null || value === undefined) return null;
    const trimmed = value.trim();
    return trimmed.length === 0 ? null : trimmed;
  }

  function toPage(query: { page?: number; pageSize?: number }): { page: number; pageSize: number; skip: number } {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    return { page, pageSize, skip: (page - 1) * pageSize };
  }

  function sortDirection(direction: string | undefined): 1 | -1 {
    return direction === "asc" ? 1 : -1;
  }

  async function loadStudentProfile(
    userId: Types.ObjectId | string,
  ): Promise<StudentProfileDocument | null> {
    return withPopulate(StudentProfileModel.findOne({ userId }), STUDENT_POPULATE);
  }

  async function loadFacultyProfile(
    userId: Types.ObjectId | string,
  ): Promise<FacultyProfileDocument | null> {
    return withPopulate(FacultyProfileModel.findOne({ userId }), FACULTY_POPULATE);
  }

  async function resolveStudentProfile(identifier: string): Promise<StudentProfileDocument | null> {
    if (!isObjectId(identifier)) return null;
    const byProfileId = await withPopulate(
      StudentProfileModel.findById(identifier),
      STUDENT_POPULATE,
    );
    if (byProfileId) return byProfileId;
    return loadStudentProfile(identifier);
  }

  async function resolveFacultyProfile(identifier: string): Promise<FacultyProfileDocument | null> {
    if (!isObjectId(identifier)) return null;
    const byProfileId = await withPopulate(
      FacultyProfileModel.findById(identifier),
      FACULTY_POPULATE,
    );
    if (byProfileId) return byProfileId;
    return loadFacultyProfile(identifier);
  }

  async function resolveUser(identifier: string): Promise<AccountDocument | null> {
    if (!isObjectId(identifier)) return null;
    const direct = await AccountsModel.findById(identifier);
    if (direct) return direct;
    const [student, faculty] = await Promise.all([
      StudentProfileModel.findOne({ userId: identifier }).select("userId"),
      FacultyProfileModel.findOne({ userId: identifier }).select("userId"),
    ]);
    const owner = student ?? faculty;
    return owner ? AccountsModel.findById(owner.userId) : null;
  }

  async function permissionsFor(user: AccountDocument): Promise<Permission[]> {
    const bundle = await deps.settings.rolePermissions(user.primaryRole);
    return resolvePermissions(user.primaryRole, bundle, {
      granted: user.permissionOverrides?.granted ?? [],
      revoked: user.permissionOverrides?.revoked ?? [],
    });
  }


  async function assertAcademicPlacement(
    input: { programmeId: string; batchId: string; sectionId: string },
    session: ClientSession | null,
  ): Promise<void> {
    const programmeModel = requireModel("Programme");
    const batchModel = requireModel("Batch");
    const sectionModel = requireModel("Section");

    const [programme, batch, section] = await Promise.all([
      programmeModel.findById(input.programmeId).session(session),
      batchModel.findById(input.batchId).session(session),
      sectionModel.findById(input.sectionId).session(session),
    ]);

    if (!programme) throw referentialIntegrity("The selected programme does not exist");
    if (!batch) throw referentialIntegrity("The selected batch does not exist");
    if (!section) throw referentialIntegrity("The selected section does not exist");

    const sectionBatchId = (section as { batchId?: unknown }).batchId;
    if (String(sectionBatchId) !== String(input.batchId)) {
      throw referentialIntegrity("The selected section does not belong to the selected batch");
    }
    const batchProgrammeId = (batch as { programmeId?: unknown }).programmeId;
    if (batchProgrammeId && String(batchProgrammeId) !== String(input.programmeId)) {
      throw referentialIntegrity("The selected batch does not belong to the selected programme");
    }
  }

  async function assertSectionBelongsToBatch(
    sectionId: string,
    batchId: unknown,
    session: ClientSession | null,
  ): Promise<void> {
    const sectionModel = requireModel("Section");
    const section = await sectionModel.findById(sectionId).session(session);
    if (!section) throw referentialIntegrity("The selected section does not exist");
    if (String((section as { batchId?: unknown }).batchId) !== String(batchId)) {
      throw referentialIntegrity("The selected section does not belong to the student's batch");
    }
  }

  async function assertDepartmentExists(
    departmentId: string,
    session: ClientSession | null,
  ): Promise<void> {
    const departmentModel = requireModel("Department");
    const department = await departmentModel.findById(departmentId).session(session);
    if (!department) throw referentialIntegrity("The selected department does not exist");
  }


  async function createStudent(
    input: CreateStudentRequest,
    actorUserId: string,
    options: CreateStudentOptions = {},
  ): Promise<CreatedAccount> {
    const generatedPassword = input.password ? null : generateTemporaryPassword();
    const passwordHash = await hasher.hash(input.password ?? (generatedPassword as string));
    const email = input.email.trim().toLowerCase();
    const enrollmentNumber = input.enrollmentNumber.trim().toUpperCase();
    const dateOfBirth = parseCalendarDate(input.dateOfBirth);
    const mustChangePassword = generatedPassword !== null ? true : input.requirePasswordChange;

    const created = await withTransaction(
      deps.mongo,
      async (session) => {
        await assertAcademicPlacement(
          { programmeId: input.programmeId, batchId: input.batchId, sectionId: input.sectionId },
          session,
        );

        if (await AccountsModel.findOne({ email }).session(session)) {
          throw duplicateRecord("An account with this email address already exists", {
            field: "email",
          });
        }
        if (await StudentProfileModel.findOne({ enrollmentNumber }).session(session)) {
          throw duplicateRecord("A student with this enrolment number already exists", {
            field: "enrollmentNumber",
          });
        }

        const [user] = await AccountsModel.create(
          [
            {
              email,
              passwordHash,
              name: input.fullName,
              roles: ["student"],
              primaryRole: "student",
              status: "active",
              statusReason: null,
              mustChangePassword,
              createdBy: actorUserId,
              updatedBy: actorUserId,
            },
          ],
          { session },
        );

        const [studentProfile] = await StudentProfileModel.create(
          [
            {
              userId: user._id,
              enrollmentNumber,
              fullName: input.fullName,
              email,
              phone: normaliseNullable(input.phone),
              dateOfBirth,
              guardianName: normaliseNullable(input.guardianName),
              guardianPhone: normaliseNullable(input.guardianPhone),
              admissionYear: input.admissionYear,
              programmeId: new Types.ObjectId(input.programmeId),
              batchId: new Types.ObjectId(input.batchId),
              sectionId: new Types.ObjectId(input.sectionId),
              status: "active",
              createdBy: actorUserId,
              updatedBy: actorUserId,
            },
          ],
          { session },
        );

        if (options.enrolOfferingIds && options.enrolOfferingIds.length > 0) {
          await enrolIntoOfferings(user._id, options.enrolOfferingIds, actorUserId, session);
        }

        await deps.audit.record({
          action: "user.created",
          resourceType: "User",
          resourceId: String(user._id),
          resourceLabel: `${input.fullName} (${enrollmentNumber})`,
          actor: { userId: actorUserId },
          changes: diffFields(
            {},
            {
              email,
              name: input.fullName,
              roles: ["student"],
              primaryRole: "student",
              status: "active",
              enrollmentNumber,
              programmeId: input.programmeId,
              batchId: input.batchId,
              sectionId: input.sectionId,
            },
          ),
          session,
        });

        return { user, studentProfile };
      },
      { logger: deps.logger, label: "users.createStudent" },
    );

    return {
      user: created.user,
      studentProfile: created.studentProfile,
      facultyProfile: null,
      temporaryPassword: generatedPassword,
    };
  }

  async function createFaculty(
    input: CreateFacultyRequest,
    actorUserId: string,
  ): Promise<CreatedAccount> {
    const generatedPassword = input.password ? null : generateTemporaryPassword();
    const passwordHash = await hasher.hash(input.password ?? (generatedPassword as string));
    const email = input.email.trim().toLowerCase();
    const employeeCode = input.employeeCode.trim().toUpperCase();
    const joiningDate = parseCalendarDate(input.joiningDate);
    const mustChangePassword = generatedPassword !== null ? true : input.requirePasswordChange;

    const created = await withTransaction(
      deps.mongo,
      async (session) => {
        await assertDepartmentExists(input.departmentId, session);

        if (await AccountsModel.findOne({ email }).session(session)) {
          throw duplicateRecord("An account with this email address already exists", {
            field: "email",
          });
        }
        if (await FacultyProfileModel.findOne({ employeeCode }).session(session)) {
          throw duplicateRecord("A faculty member with this employee code already exists", {
            field: "employeeCode",
          });
        }

        const [user] = await AccountsModel.create(
          [
            {
              email,
              passwordHash,
              name: input.fullName,
              roles: ["faculty"],
              primaryRole: "faculty",
              status: "active",
              statusReason: null,
              mustChangePassword,
              createdBy: actorUserId,
              updatedBy: actorUserId,
            },
          ],
          { session },
        );

        const [facultyProfile] = await FacultyProfileModel.create(
          [
            {
              userId: user._id,
              employeeCode,
              fullName: input.fullName,
              email,
              phone: normaliseNullable(input.phone),
              designation: normaliseNullable(input.designation),
              joiningDate,
              departmentId: new Types.ObjectId(input.departmentId),
              status: "active",
              createdBy: actorUserId,
              updatedBy: actorUserId,
            },
          ],
          { session },
        );

        await deps.audit.record({
          action: "user.created",
          resourceType: "User",
          resourceId: String(user._id),
          resourceLabel: `${input.fullName} (${employeeCode})`,
          actor: { userId: actorUserId },
          changes: diffFields(
            {},
            {
              email,
              name: input.fullName,
              roles: ["faculty"],
              primaryRole: "faculty",
              status: "active",
              employeeCode,
              departmentId: input.departmentId,
            },
          ),
          session,
        });

        return { user, facultyProfile };
      },
      { logger: deps.logger, label: "users.createFaculty" },
    );

    return {
      user: created.user,
      studentProfile: null,
      facultyProfile: created.facultyProfile,
      temporaryPassword: generatedPassword,
    };
  }

  async function enrolIntoOfferings(
    studentUserId: unknown,
    offeringIds: readonly string[],
    actorUserId: string,
    session: ClientSession | null,
  ): Promise<void> {
    const offeringModel = requireModel("CourseOffering");
    const enrolmentModel = requireModel("Enrolment");
    const unique = [...new Set(offeringIds)];

    const offerings = (await offeringModel
      .find({ _id: { $in: unique.map((id) => new Types.ObjectId(id)) } })
      .session(session)) as Array<{ _id: unknown }>;
    const found = new Set(offerings.map((offering) => String(offering._id)));
    for (const id of unique) {
      if (!found.has(id)) {
        throw referentialIntegrity(`Course offering ${id} does not exist`);
      }
    }

    await enrolmentModel.create(
      unique.map((courseOfferingId) => ({
        courseOfferingId: new Types.ObjectId(courseOfferingId),
        studentUserId,
        status: "active",
        enrolledAt: new Date(),
        enrolledBy: actorUserId,
      })),
      { session },
    );
  }


  async function updateStudent(
    identifier: string,
    input: UpdateStudentRequest,
    actorUserId: string,
  ): Promise<StudentProfileDocument> {
    const existing = await resolveStudentProfile(identifier);
    if (!existing) throw notFound("Student", identifier);

    if (input.sectionId !== undefined) {
      await assertSectionBelongsToBatch(input.sectionId, existing.batchId, null);
    }

    return withTransaction(
      deps.mongo,
      async (session) => {
        const profile = await StudentProfileModel.findById(existing._id).session(session);
        if (!profile) throw notFound("Student", identifier);

        const patch: Record<string, unknown> = {};
        if (input.fullName !== undefined) patch["fullName"] = input.fullName;
        if (input.email !== undefined) patch["email"] = input.email.trim().toLowerCase();
        if (input.phone !== undefined) patch["phone"] = normaliseNullable(input.phone);
        if (input.dateOfBirth !== undefined) patch["dateOfBirth"] = parseCalendarDate(input.dateOfBirth);
        if (input.guardianName !== undefined) patch["guardianName"] = normaliseNullable(input.guardianName);
        if (input.guardianPhone !== undefined) patch["guardianPhone"] = normaliseNullable(input.guardianPhone);
        if (input.photoUrl !== undefined) patch["photoUrl"] = normaliseNullable(input.photoUrl);
        if (input.sectionId !== undefined) patch["sectionId"] = new Types.ObjectId(input.sectionId);
        if (input.status !== undefined) patch["status"] = input.status;

        const before: Record<string, unknown> = {};
        for (const field of Object.keys(patch)) before[field] = profile.get(field) ?? null;

        profile.set(patch);
        profile.set("updatedBy", actorUserId);
        await profile.save({ session });

        const accountPatch: Record<string, unknown> = { updatedBy: actorUserId };
        if (input.fullName !== undefined) accountPatch["name"] = input.fullName;
        if (input.email !== undefined) accountPatch["email"] = input.email.trim().toLowerCase();
        if (Object.keys(accountPatch).length > 1) {
          await AccountsModel.updateOne({ _id: profile.userId }, { $set: accountPatch }, { session: session ?? undefined });
        }

        await deps.audit.record({
          action: "user.updated",
          resourceType: "StudentProfile",
          resourceId: String(profile._id),
          resourceLabel: profile.fullName,
          actor: { userId: actorUserId },
          changes: diffFields(before, patch),
          session,
        });

        return profile;
      },
      { logger: deps.logger, label: "users.updateStudent" },
    );
  }

  async function updateFaculty(
    identifier: string,
    input: UpdateFacultyRequest,
    actorUserId: string,
  ): Promise<FacultyProfileDocument> {
    const existing = await resolveFacultyProfile(identifier);
    if (!existing) throw notFound("Faculty member", identifier);

    if (input.departmentId !== undefined) {
      await assertDepartmentExists(input.departmentId, null);
    }

    return withTransaction(
      deps.mongo,
      async (session) => {
        const profile = await FacultyProfileModel.findById(existing._id).session(session);
        if (!profile) throw notFound("Faculty member", identifier);

        const patch: Record<string, unknown> = {};
        if (input.fullName !== undefined) patch["fullName"] = input.fullName;
        if (input.email !== undefined) patch["email"] = input.email.trim().toLowerCase();
        if (input.phone !== undefined) patch["phone"] = normaliseNullable(input.phone);
        if (input.designation !== undefined) patch["designation"] = normaliseNullable(input.designation);
        if (input.joiningDate !== undefined) patch["joiningDate"] = parseCalendarDate(input.joiningDate);
        if (input.photoUrl !== undefined) patch["photoUrl"] = normaliseNullable(input.photoUrl);
        if (input.departmentId !== undefined) patch["departmentId"] = new Types.ObjectId(input.departmentId);
        if (input.status !== undefined) patch["status"] = input.status;

        const before: Record<string, unknown> = {};
        for (const field of Object.keys(patch)) before[field] = profile.get(field) ?? null;

        profile.set(patch);
        profile.set("updatedBy", actorUserId);
        await profile.save({ session });

        const accountPatch: Record<string, unknown> = { updatedBy: actorUserId };
        if (input.fullName !== undefined) accountPatch["name"] = input.fullName;
        if (input.email !== undefined) accountPatch["email"] = input.email.trim().toLowerCase();
        if (Object.keys(accountPatch).length > 1) {
          await AccountsModel.updateOne({ _id: profile.userId }, { $set: accountPatch }, { session: session ?? undefined });
        }

        await deps.audit.record({
          action: "user.updated",
          resourceType: "FacultyProfile",
          resourceId: String(profile._id),
          resourceLabel: profile.fullName,
          actor: { userId: actorUserId },
          changes: diffFields(before, patch),
          session,
        });

        return profile;
      },
      { logger: deps.logger, label: "users.updateFaculty" },
    );
  }

  async function updateAccountStatus(
    identifier: string,
    input: { status: string; reason?: string },
    actorUserId: string,
  ): Promise<AccountDocument> {
    const account = await resolveUser(identifier);
    if (!account) throw notFound("Account", identifier);

    const status = input.status as AccountDocument["status"];
    const reason = input.reason ?? null;

    const updated = await withTransaction(
      deps.mongo,
      async (session) => {
        const user = await AccountsModel.findById(account._id).session(session);
        if (!user) throw notFound("Account", identifier);

        const before = { status: user.status, statusReason: user.statusReason ?? null };
        user.status = status;
        user.statusReason = reason;
        if (status !== "active") {
          user.tokenVersion += 1;
        } else {
          user.failedLoginAttempts = 0;
          user.lockedUntil = null;
        }
        user.set("updatedBy", actorUserId);
        await user.save({ session });

        await deps.audit.record({
          action: "user.status_changed",
          resourceType: "User",
          resourceId: String(user._id),
          resourceLabel: user.email,
          actor: { userId: actorUserId },
          changes: diffFields(before, { status: user.status, statusReason: user.statusReason }),
          reason,
          session,
        });

        return user;
      },
      { logger: deps.logger, label: "users.updateAccountStatus" },
    );

    if (status !== "active") {
      await deps.sessions.destroyAllForUser(String(updated._id));
    }

    return updated;
  }

  async function updateAccountPermissions(
    identifier: string,
    overrides: { granted?: readonly string[]; revoked?: readonly string[] },
    actorUserId: string,
  ): Promise<AccountDocument> {
    const granted = [...new Set(overrides.granted ?? [])];
    const revoked = [...new Set(overrides.revoked ?? [])];

    const unknown = [...granted, ...revoked].filter((key) => !isKnownPermission(key));
    if (unknown.length > 0) {
      throw validationError("Some permissions are not recognised", [
        {
          path: "permissions",
          code: "invalid_enum_value",
          message: `Unknown permission${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}`,
        },
      ]);
    }
    const both = granted.filter((key) => revoked.includes(key));
    if (both.length > 0) {
      throw validationError("A permission cannot be both granted and revoked", [
        {
          path: "permissions",
          code: "custom",
          message: `Granted and revoked at the same time: ${both.join(", ")}`,
        },
      ]);
    }

    const account = await resolveUser(identifier);
    if (!account) throw notFound("Account", identifier);

    const before = {
      granted: [...(account.permissionOverrides?.granted ?? [])],
      revoked: [...(account.permissionOverrides?.revoked ?? [])],
    };

    const updated = await AccountsModel.findByIdAndUpdate(
      account._id,
      {
        $set: {
          permissionOverrides: { granted, revoked },
          updatedBy: actorUserId,
        },
      },
      { new: true, runValidators: true },
    );
    if (!updated) throw notFound("Account", identifier);

    await deps.audit.record({
      action: "user.permissions_changed",
      resourceType: "User",
      resourceId: String(updated._id),
      resourceLabel: updated.email,
      actor: { userId: actorUserId },
      changes: diffFields(before, { granted, revoked }),
    });

    await deps.cache.invalidate({ groups: ["users", "dashboards"] });

    return updated;
  }

  async function resetPasswordByAdmin(
    identifier: string,
    input: { newPassword?: string; requirePasswordChange: boolean },
    actorUserId: string,
  ): Promise<ResetPasswordOutcome> {
    const account = await resolveUser(identifier);
    if (!account) throw notFound("Account", identifier);

    const generatedPassword = input.newPassword ? null : generateTemporaryPassword();
    const passwordHash = await hasher.hash(input.newPassword ?? (generatedPassword as string));
    const mustChangePassword = generatedPassword !== null ? true : input.requirePasswordChange;

    const updated = await AccountsModel.findByIdAndUpdate(
      account._id,
      {
        $set: {
          passwordHash,
          mustChangePassword,
          passwordChangedAt: new Date(),
          updatedBy: actorUserId,
        },
        $inc: { tokenVersion: 1 },
      },
      { new: true, runValidators: true },
    );
    if (!updated) throw notFound("Account", identifier);

    await deps.sessions.destroyAllForUser(String(updated._id));

    await deps.audit.record({
      action: "user.password_reset_by_admin",
      resourceType: "User",
      resourceId: String(updated._id),
      resourceLabel: updated.email,
      actor: { userId: actorUserId },
      reason: input.newPassword
        ? "Administrator set a new password"
        : "Administrator issued a temporary password",
    });

    return { user: updated, temporaryPassword: generatedPassword };
  }


  async function findById(id: string): Promise<AccountDocument | null> {
    if (!isObjectId(id)) return null;
    return AccountsModel.findById(id);
  }

  async function findByEmail(email: string): Promise<AccountDocument | null> {
    const normalised = email.trim().toLowerCase();
    if (!normalised) return null;
    return AccountsModel.findOne({ email: normalised });
  }

  async function findByIdentifier(identifier: string): Promise<UserLookup | null> {
    const raw = identifier.trim();
    if (raw.length === 0) return null;
    const email = raw.toLowerCase();
    const code = raw.toUpperCase();

    const [byEmail, studentByCode, facultyByCode] = await Promise.all([
      AccountsModel.findOne({ email }).select("+passwordHash"),
      StudentProfileModel.findOne({ enrollmentNumber: code }).select("userId"),
      FacultyProfileModel.findOne({ employeeCode: code }).select("userId"),
    ]);

    let account = byEmail;
    if (!account && studentByCode) {
      account = await AccountsModel.findById(studentByCode.userId).select("+passwordHash");
    }
    if (!account && facultyByCode) {
      account = await AccountsModel.findById(facultyByCode.userId).select("+passwordHash");
    }
    if (!account) return null;

    const [studentProfile, facultyProfile] = await Promise.all([
      loadStudentProfile(account._id),
      loadFacultyProfile(account._id),
    ]);

    return { user: account, studentProfile, facultyProfile };
  }

  async function loadPrincipal(userId: string): Promise<PrincipalSnapshot | null> {
    if (!isObjectId(userId)) return null;
    const user = await AccountsModel.findById(userId);
    if (!user) return null;
    const [studentProfile, facultyProfile, permissions] = await Promise.all([
      loadStudentProfile(user._id),
      loadFacultyProfile(user._id),
      permissionsFor(user),
    ]);
    return { user, studentProfile, facultyProfile, permissions };
  }

  async function getStudentById(id: string): Promise<StudentProfileDocument> {
    const profile = await resolveStudentProfile(id);
    if (!profile) throw notFound("Student", id);
    return profile;
  }

  async function getFacultyById(id: string): Promise<FacultyProfileDocument> {
    const profile = await resolveFacultyProfile(id);
    if (!profile) throw notFound("Faculty member", id);
    return profile;
  }

  async function listStudents(query: ListStudentsQuery): Promise<Paginated<StudentProfileDocument>> {
    const filter: StudentProfileFilter = {};
    if (query.programmeId) filter.programmeId = new Types.ObjectId(query.programmeId);
    if (query.batchId) filter.batchId = new Types.ObjectId(query.batchId);
    if (query.sectionId) filter.sectionId = new Types.ObjectId(query.sectionId);
    if (query.status) filter.status = query.status;
    if (query.search) filter.$text = { $search: normaliseSearchTerm(query.search) };

    if (query.accountStatus) {
      const matchingUserIds = await AccountsModel.distinct("_id", {
        status: query.accountStatus,
      });
      filter.userId = { $in: matchingUserIds };
    }

    const { pageSize, skip } = toPage(query);
    const sort = { [query.sortBy]: sortDirection(query.sortDir) };

    const itemsQuery = withPopulate(
      StudentProfileModel.find(filter)
        .select(STUDENT_PROJECTION)
        .sort(sort)
        .skip(skip)
        .limit(pageSize),
      STUDENT_POPULATE,
    );

    const [items, total] = await Promise.all([
      itemsQuery,
      StudentProfileModel.countDocuments(filter),
    ]);
    return { items, total };
  }

  async function listFaculty(query: ListFacultyQuery): Promise<Paginated<FacultyProfileDocument>> {
    const filter: FacultyProfileFilter = {};
    if (query.departmentId) filter.departmentId = new Types.ObjectId(query.departmentId);
    if (query.status) filter.status = query.status;
    if (query.search) filter.$text = { $search: normaliseSearchTerm(query.search) };

    if (query.accountStatus) {
      const matchingUserIds = await AccountsModel.distinct("_id", {
        status: query.accountStatus,
      });
      filter.userId = { $in: matchingUserIds };
    }

    const { pageSize, skip } = toPage(query);
    const sort = { [query.sortBy]: sortDirection(query.sortDir) };

    const itemsQuery = withPopulate(
      FacultyProfileModel.find(filter)
        .select(FACULTY_PROJECTION)
        .sort(sort)
        .skip(skip)
        .limit(pageSize),
      FACULTY_POPULATE,
    );

    const [items, total] = await Promise.all([
      itemsQuery,
      FacultyProfileModel.countDocuments(filter),
    ]);
    return { items, total };
  }

  async function listAccounts(query: ListAccountsQuery): Promise<Paginated<PrincipalSnapshot>> {
    const filter: UserFilter = {};
    if (query.status) filter.status = query.status;
    if (query.role) filter.roles = query.role;
    if (query.search) filter.$text = { $search: normaliseSearchTerm(query.search) };

    const sortBy = query.sortBy && ACCOUNT_SORT_FIELDS.has(query.sortBy) ? query.sortBy : "createdAt";
    const { pageSize, skip } = toPage(query);

    const itemsQuery = AccountsModel.find(filter)
      .select(USER_PROJECTION)
      .sort({ [sortBy]: sortDirection(query.sortDir) })
      .skip(skip)
      .limit(pageSize);

    const [users, total] = await Promise.all([itemsQuery, AccountsModel.countDocuments(filter)]);

    const userIds = users.map((user) => user._id);
    const studentQuery = withPopulate(
      StudentProfileModel.find({ userId: { $in: userIds } }).select(STUDENT_PROJECTION),
      STUDENT_POPULATE,
    );
    const facultyQuery = withPopulate(
      FacultyProfileModel.find({ userId: { $in: userIds } }).select(FACULTY_PROJECTION),
      FACULTY_POPULATE,
    );

    const [students, faculty] = await Promise.all([studentQuery, facultyQuery]);
    const studentByUser = new Map(students.map((profile) => [String(profile.userId), profile]));
    const facultyByUser = new Map(faculty.map((profile) => [String(profile.userId), profile]));

    const roleBundles = new Map<UserRole, readonly string[]>();
    for (const role of new Set(users.map((user) => user.primaryRole))) {
      roleBundles.set(role, await deps.settings.rolePermissions(role));
    }

    const items: PrincipalSnapshot[] = users.map((user) => ({
      user,
      studentProfile: studentByUser.get(String(user._id)) ?? null,
      facultyProfile: facultyByUser.get(String(user._id)) ?? null,
      permissions: resolvePermissions(user.primaryRole, roleBundles.get(user.primaryRole), {
        granted: user.permissionOverrides?.granted ?? [],
        revoked: user.permissionOverrides?.revoked ?? [],
      }),
    }));

    return { items, total };
  }


  async function updateOwnProfile(
    userId: string,
    input: UpdateOwnProfileRequest,
  ): Promise<StudentProfileDocument | FacultyProfileDocument> {
    const [student, faculty] = await Promise.all([
      StudentProfileModel.findOne({ userId }),
      FacultyProfileModel.findOne({ userId }),
    ]);

    if (student) {
      const patch: Record<string, unknown> = {};
      if (input.phone !== undefined) patch["phone"] = normaliseNullable(input.phone);
      if (input.guardianName !== undefined) patch["guardianName"] = normaliseNullable(input.guardianName);
      if (input.guardianPhone !== undefined) patch["guardianPhone"] = normaliseNullable(input.guardianPhone);
      if (input.photoUrl !== undefined) patch["photoUrl"] = normaliseNullable(input.photoUrl);

      const before: Record<string, unknown> = {};
      for (const field of Object.keys(patch)) before[field] = student.get(field) ?? null;

      student.set(patch);
      student.set("updatedBy", userId);
      await student.save();

      await deps.audit.record({
        action: "user.updated",
        resourceType: "StudentProfile",
        resourceId: String(student._id),
        resourceLabel: student.fullName,
        actor: { userId },
        changes: diffFields(before, patch),
      });
      return student;
    }

    if (faculty) {
      if (input.guardianName !== undefined || input.guardianPhone !== undefined) {
        throw validationError("Guardian contact details do not apply to faculty accounts", [
          {
            path: "guardianName",
            code: "custom",
            message: "Not applicable to a faculty account",
          },
        ]);
      }
      const patch: Record<string, unknown> = {};
      if (input.phone !== undefined) patch["phone"] = normaliseNullable(input.phone);
      if (input.photoUrl !== undefined) patch["photoUrl"] = normaliseNullable(input.photoUrl);

      const before: Record<string, unknown> = {};
      for (const field of Object.keys(patch)) before[field] = faculty.get(field) ?? null;

      faculty.set(patch);
      faculty.set("updatedBy", userId);
      await faculty.save();

      await deps.audit.record({
        action: "user.updated",
        resourceType: "FacultyProfile",
        resourceId: String(faculty._id),
        resourceLabel: faculty.fullName,
        actor: { userId },
        changes: diffFields(before, patch),
      });
      return faculty;
    }

    throw notFound("Profile for this account");
  }

  async function changeOwnEmail(userId: string, input: ChangeEmailRequest): Promise<AccountDocument> {
    const user = await AccountsModel.findById(userId).select("+passwordHash");
    if (!user) throw notFound("Account", userId);
    if (!user.passwordHash) {
      throw validationError("This account has no password yet; complete your account setup first", [
        { path: "currentPassword", code: "custom", message: "No password is set on this account" },
      ]);
    }

    const verified = await hasher.verify(user.passwordHash, input.currentPassword);
    if (!verified) {
      throw validationError("Your current password is not correct", [
        { path: "currentPassword", code: "invalid", message: "Not the account's current password" },
      ]);
    }

    const email = input.email.trim().toLowerCase();
    if (email === user.email) return user;

    return withTransaction(
      deps.mongo,
      async (session) => {
        const taken = await AccountsModel.findOne({ email, _id: { $ne: user._id } }).session(session);
        if (taken) {
          throw duplicateRecord("That email address is already in use", { field: "email" });
        }

        const updated = await AccountsModel.findByIdAndUpdate(
          user._id,
          { $set: { email, updatedBy: userId } },
          { new: true, session, runValidators: true },
        );
        if (!updated) throw notFound("Account", userId);

        await Promise.all([
          StudentProfileModel.updateOne(
            { userId: user._id },
            { $set: { email } },
            { session: session ?? undefined },
          ),
          FacultyProfileModel.updateOne(
            { userId: user._id },
            { $set: { email } },
            { session: session ?? undefined },
          ),
        ]);

        await deps.audit.record({
          action: "user.updated",
          resourceType: "User",
          resourceId: String(user._id),
          actor: { userId },
          changes: diffFields({ email: user.email }, { email }),
          session,
        });

        return updated;
      },
      { logger: deps.logger, label: "users.changeOwnEmail" },
    );
  }

  return {
    findById,
    findByEmail,
    findByIdentifier,
    loadPrincipal,
    permissionsFor,
    createStudent,
    createFaculty,
    updateStudent,
    updateFaculty,
    updateAccountStatus,
    updateAccountPermissions,
    resetPasswordByAdmin,
    getStudentById,
    getFacultyById,
    listStudents,
    listFaculty,
    listAccounts,
    updateOwnProfile,
    changeOwnEmail,
  };
}

function isKnownPermission(value: string): boolean {
  return isPermission(value);
}
