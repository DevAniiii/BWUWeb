import { Types } from "mongoose";

import {
  DEFAULT_ASSESSMENT_SCHEME,
  DEFAULT_ATTENDANCE_POLICY,
  PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
} from "@ams/contracts";

import type { TestHarness } from "./harness.js";

/**
 * Test fixtures.
 *
 * Every fixture creates the *minimum* graph a scenario needs, and creates it through
 * the models rather than by calling the API. Fast, direct setup keeps an integration
 * test about the behaviour under test instead of about the eight requests required to
 * reach it. Where the creation path itself is the subject — sign-in, attendance
 * submission, publication — the test calls the API instead, and those are the tests
 * that exercise authorisation and validation end to end.
 *
 * All data is synthetic and uses the reserved `.example.edu` domain, so a fixture can
 * never send mail to, or collide with, a real institution.
 */

export interface FixtureContext {
  readonly harness: TestHarness;
  readonly ids: {
    department: string;
    programme: string;
    academicYear: string;
    term: string;
    batch: string;
    section: string;
    course: string;
    offering: string;
    facultyUserId: string;
    facultyProfileId: string;
    studentUserId: string;
    studentProfileId: string;
    enrolmentId: string;
  };
}

let counter = 0;
function uniqueSuffix(): string {
  counter += 1;
  return `${Date.now().toString(36)}${counter.toString(36)}`.toUpperCase();
}

/**
 * The shared password for every fixture account.
 *
 * It satisfies the production policy, so the hashing path exercised here is the same
 * one that runs in production — a test-only lax digest would leave the real policy
 * untested.
 */
export const FIXTURE_PASSWORD = "Fixture-Passphrase-91";

export async function createAcademicStructure(harness: TestHarness): Promise<{
  departmentId: string;
  programmeId: string;
  academicYearId: string;
  termId: string;
  batchId: string;
  sectionId: string;
}> {
  const {
    DepartmentModel,
    ProgrammeModel,
    AcademicYearModel,
    AcademicTermModel,
    BatchModel,
    SectionModel,
  } = await import("../modules/academic/index.js");

  const suffix = uniqueSuffix();

  const department = await DepartmentModel.create({
    code: `D${suffix.slice(0, 4)}`,
    name: `Department of Testing ${suffix}`,
    status: "active",
  });

  const programme = await ProgrammeModel.create({
    code: `P${suffix.slice(0, 4)}`,
    name: `Programme ${suffix}`,
    departmentId: department._id,
    durationYears: 4,
    totalTerms: 8,
    status: "active",
  });

  const academicYear = await AcademicYearModel.create({
    code: `AY-${suffix}`,
    name: `Academic Year ${suffix}`,
    startDate: "2025-07-01",
    endDate: "2026-06-30",
    isCurrent: true,
    status: "active",
  });

  const term = await AcademicTermModel.create({
    academicYearId: academicYear._id,
    code: `T-${suffix}`,
    name: `Term ${suffix}`,
    sequence: 1,
    startDate: "2025-07-21",
    endDate: "2025-11-28",
    isCurrent: true,
    status: "active",
  });

  const batch = await BatchModel.create({
    code: `B-${suffix}`,
    name: `Batch ${suffix}`,
    programmeId: programme._id,
    admissionYear: 2025,
    expectedGraduationYear: 2029,
    status: "active",
  });

  const section = await SectionModel.create({
    batchId: batch._id,
    code: "A",
    name: `Section A ${suffix}`,
    capacity: 70,
    programmeId: programme._id,
    status: "active",
  });

  return {
    departmentId: String(department._id),
    programmeId: String(programme._id),
    academicYearId: String(academicYear._id),
    termId: String(term._id),
    batchId: String(batch._id),
    sectionId: String(section._id),
  };
}

export interface CreateAccountOptions {
  readonly fullName?: string;
  readonly email?: string;
  readonly password?: string;
  readonly roles?: Array<"student" | "faculty" | "admin">;
}

/**
 * Creates an account with a real password hash.
 *
 * The hash is produced with production parameters even though that is slow, because a
 * test that signs in against a cheaper digest would not catch a change that breaks
 * verification.
 */
export async function createAccount(
  harness: TestHarness,
  options: CreateAccountOptions = {},
): Promise<{ userId: string; email: string; password: string }> {
  const { UserModel } = await import("../modules/users/index.js");
  const { createPasswordHasher } = await import("../infra/crypto/password.js");

  const suffix = uniqueSuffix();
  const roles = options.roles ?? ["student"];
  const primaryRole = roles.includes("admin") ? "admin" : roles.includes("faculty") ? "faculty" : "student";
  const email = options.email ?? `${primaryRole}.${suffix.toLowerCase()}@test.example.edu`;
  const password = options.password ?? FIXTURE_PASSWORD;

  // The container's hasher is the same implementation the app uses; building a second
  // one here would mean the fixtures could drift from the login path.
  const hasher = createPasswordHasher(harness.env);
  const passwordHash = await hasher.hash(password);

  const user = await UserModel.create({
    email,
    name: options.fullName ?? `Fixture ${primaryRole} ${suffix}`,
    passwordHash,
    roles,
    primaryRole,
    status: "active",
    mustChangePassword: false,
    tokenVersion: 0,
    passwordChangedAt: new Date(),
  });

  return { userId: String(user._id), email, password };
}

export async function createStudent(
  harness: TestHarness,
  structure: Awaited<ReturnType<typeof createAcademicStructure>>,
  overrides: { readonly sectionId?: string; readonly programmeId?: string; readonly batchId?: string } = {},
): Promise<{ userId: string; profileId: string; enrollmentNumber: string; email: string; password: string }> {
  const { StudentProfileModel } = await import("../modules/users/index.js");
  const suffix = uniqueSuffix();
  const account = await createAccount(harness, { roles: ["student"] });
  const enrollmentNumber = `ENR${suffix.slice(0, 8)}`;

  const profile = await StudentProfileModel.create({
    userId: account.userId,
    enrollmentNumber,
    fullName: `Fixture Student ${suffix}`,
    email: account.email,
    admissionYear: 2025,
    departmentId: structure.departmentId,
    programmeId: overrides.programmeId ?? structure.programmeId,
    batchId: overrides.batchId ?? structure.batchId,
    sectionId: overrides.sectionId ?? structure.sectionId,
    rollNumber: suffix.slice(0, 3),
    status: "active",
  });

  return {
    userId: account.userId,
    profileId: String(profile._id),
    enrollmentNumber,
    email: account.email,
    password: account.password,
  };
}

export async function createFacultyMember(
  harness: TestHarness,
  structure: Awaited<ReturnType<typeof createAcademicStructure>>,
): Promise<{ userId: string; profileId: string; employeeCode: string; email: string; password: string }> {
  const { FacultyProfileModel } = await import("../modules/users/index.js");
  const suffix = uniqueSuffix();
  const account = await createAccount(harness, { roles: ["faculty"] });
  const employeeCode = `EMP${suffix.slice(0, 8)}`;

  const profile = await FacultyProfileModel.create({
    userId: account.userId,
    employeeCode,
    fullName: `Fixture Faculty ${suffix}`,
    email: account.email,
    designation: "Assistant Professor",
    departmentId: structure.departmentId,
    status: "active",
  });

  return {
    userId: account.userId,
    profileId: String(profile._id),
    employeeCode,
    email: account.email,
    password: account.password,
  };
}

export async function createAdministrator(harness: TestHarness): Promise<{
  userId: string;
  email: string;
  password: string;
}> {
  return createAccount(harness, { roles: ["admin"] });
}

export async function createOffering(
  harness: TestHarness,
  structure: Awaited<ReturnType<typeof createAcademicStructure>>,
  options: { readonly courseCode?: string; readonly credits?: number } = {},
): Promise<{ offeringId: string; courseId: string }> {
  const { CourseModel, CourseOfferingModel } = await import("../modules/courses/index.js");
  const suffix = uniqueSuffix();

  const course = await CourseModel.create({
    code: options.courseCode ?? `C${suffix.slice(0, 5)}`,
    title: `Fixture Course ${suffix}`,
    departmentId: structure.departmentId,
    credits: options.credits ?? 4,
    courseType: "theory",
    status: "active",
  });

  const offering = await CourseOfferingModel.create({
    courseId: course._id,
    termId: structure.termId,
    sectionId: structure.sectionId,
    programmeId: structure.programmeId,
    batchId: structure.batchId,
    departmentId: structure.departmentId,
    mode: "lecture",
    credits: options.credits ?? 4,
    assessmentSchemeOverride: null,
    attendancePolicyOverrideId: null,
    enrolledCount: 0,
    status: "active",
  });

  return { offeringId: String(offering._id), courseId: String(course._id) };
}

/**
 * Assigns a faculty member to an offering.
 *
 * The partial unique index allows exactly one *active* holder per role, so this is
 * also the fixture used by the tests that assert a replacement ends the previous
 * assignment rather than adding a second primary.
 */
export async function assignFaculty(
  harness: TestHarness,
  structure: Awaited<ReturnType<typeof createAcademicStructure>>,
  offeringId: string,
  facultyUserId: string,
  role: "primary" | "co_faculty" = "primary",
): Promise<string> {
  const { FacultyAssignmentModel } = await import("../modules/assignments/index.js");
  const assignment = await FacultyAssignmentModel.create({
    courseOfferingId: offeringId,
    facultyUserId,
    departmentId: structure.departmentId,
    role,
    assignedAt: new Date(),
    assignedBy: null,
    isActive: true,
  });
  return String(assignment._id);
}

export async function enrolStudent(
  harness: TestHarness,
  structure: Awaited<ReturnType<typeof createAcademicStructure>>,
  offeringId: string,
  studentUserId: string,
): Promise<string> {
  const { EnrolmentModel } = await import("../modules/enrolments/index.js");
  const { CourseOfferingModel } = await import("../modules/courses/index.js");

  const enrolment = await EnrolmentModel.create({
    courseOfferingId: offeringId,
    studentUserId,
    sectionId: structure.sectionId,
    termId: structure.termId,
    programmeId: structure.programmeId,
    batchId: structure.batchId,
    status: "active",
    enrolledAt: new Date(),
    enrolledBy: null,
  });
  await CourseOfferingModel.updateOne({ _id: offeringId }, { $inc: { enrolledCount: 1 } });
  return String(enrolment._id);
}

/** Installs the institution-scope attendance policy and assessment scheme. */
export async function installPolicies(
  harness: TestHarness,
  overrides: { readonly minimumAttendancePercentage?: number } = {},
): Promise<void> {
  const { AttendancePolicyModel, AssessmentSchemeModel } = await import(
    "../modules/settings/settings.model.js"
  );

  await AttendancePolicyModel.findOneAndUpdate(
    { scope: "institution", scopeRefId: null },
    {
      $set: {
        name: "Fixture institution policy",
        scope: "institution",
        scopeRefId: null,
        policy: {
          ...DEFAULT_ATTENDANCE_POLICY,
          ...(overrides.minimumAttendancePercentage !== undefined
            ? { minimumAttendancePercentage: overrides.minimumAttendancePercentage }
            : {}),
        },
        status: "active",
      },
    },
    { upsert: true },
  );

  await AssessmentSchemeModel.findOneAndUpdate(
    { scope: "institution", scopeRefId: null },
    {
      $set: {
        name: "Fixture institution scheme",
        scope: "institution",
        scopeRefId: null,
        scheme: DEFAULT_ASSESSMENT_SCHEME,
        status: "active",
      },
    },
    { upsert: true },
  );
}

/**
 * Signs in through the real endpoint and returns the cookie jar plus the CSRF token.
 *
 * Using the real endpoint rather than minting a session directly is what makes the
 * authorisation tests meaningful: they run against the same session middleware, cookie
 * attributes and CSRF derivation the browser encounters.
 */
export async function signIn(
  harness: TestHarness,
  credentials: { readonly email: string; readonly password: string },
): Promise<{ agent: ReturnType<typeof import("supertest").agent>; csrfToken: string; userId: string }> {
  const agent = harness.agent();
  const response = await agent
    .post(`${harness.env.API_BASE_PATH}/auth/login`)
    .send({ identifier: credentials.email, password: credentials.password })
    .expect(200);

  const body = response.body as { data: { csrfToken: string; user: { id: string } } };
  return { agent, csrfToken: body.data.csrfToken, userId: body.data.user.id };
}

/** Convenience: the standard headers a browser would send for a mutation. */
export function mutationHeaders(csrfToken: string): Record<string, string> {
  return { "x-csrf-token": csrfToken, "content-type": "application/json" };
}

export { PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, Types };
