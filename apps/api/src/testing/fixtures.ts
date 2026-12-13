import { Types } from "mongoose";

import {
  DEFAULT_ASSESSMENT_SCHEME,
  DEFAULT_ATTENDANCE_POLICY,
  PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
} from "@ams/contracts";

import type { TestHarness } from "./harness.js";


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

export function mutationHeaders(csrfToken: string): Record<string, string> {
  return { "x-csrf-token": csrfToken, "content-type": "application/json" };
}

export { PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, Types };
