import type { RequestHandler } from "express";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { DEFAULT_ASSESSMENT_SCHEME, type Permission } from "@ams/contracts";

import type { AuditService } from "../audit/audit.service.js";
import type { Deps } from "../module-deps.js";

/**
 * Service tests for the assessments module.
 *
 * The models are mocked, so these tests describe the *decisions* the service makes
 * — which rows are written, which are rejected, what a student may see — rather than
 * MongoDB behaviour. The database-level guarantees (the unique
 * `{ assessmentId, studentUserId }` index, transactional atomicity) are exercised
 * by the integration suite against a real replica set.
 *
 * The frozen sibling modules (`courses`, `assignments`, `enrolments`, `users`) are
 * mocked as well: this module must be testable without the rest of the application
 * compiled, which is the whole point of the `Deps` composition contract.
 */

vi.mock("../courses/course-offering.model.js", () => ({
  CourseOfferingModel: { findOne: vi.fn(), find: vi.fn(), countDocuments: vi.fn() },
}));
vi.mock("../courses/course.model.js", () => ({
  CourseModel: { find: vi.fn() },
}));
vi.mock("../assignments/faculty-assignment.model.js", () => ({
  FacultyAssignmentModel: { exists: vi.fn(), find: vi.fn() },
}));
vi.mock("../enrolments/enrolment.model.js", () => ({
  EnrolmentModel: { find: vi.fn(), aggregate: vi.fn(), countDocuments: vi.fn() },
}));
vi.mock("../users/student-profile.model.js", () => ({
  StudentProfileModel: { findOne: vi.fn(), find: vi.fn() },
}));
vi.mock("./assessment-definition.model.js", () => ({
  AssessmentDefinitionModel: {
    findOne: vi.fn(),
    find: vi.fn(),
    create: vi.fn(),
    updateOne: vi.fn(),
    countDocuments: vi.fn(),
  },
  newResultsVersion: vi.fn(() => "regenerated-token"),
}));
vi.mock("./assessment-result.model.js", () => ({
  AssessmentResultModel: {
    find: vi.fn(),
    findOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
    bulkWrite: vi.fn(),
    updateMany: vi.fn(),
    updateOne: vi.fn(),
    aggregate: vi.fn(),
    countDocuments: vi.fn(),
  },
}));
vi.mock("./assessment-revision.model.js", () => ({
  AssessmentRevisionModel: {
    create: vi.fn(),
    insertMany: vi.fn(),
    find: vi.fn(),
    countDocuments: vi.fn(),
  },
}));

import { FacultyAssignmentModel } from "../assignments/faculty-assignment.model.js";
import { CourseModel } from "../courses/course.model.js";
import { CourseOfferingModel } from "../courses/course-offering.model.js";
import { EnrolmentModel } from "../enrolments/enrolment.model.js";
import { StudentProfileModel } from "../users/student-profile.model.js";

import { AssessmentDefinitionModel } from "./assessment-definition.model.js";
import { AssessmentResultModel } from "./assessment-result.model.js";
import { AssessmentRevisionModel } from "./assessment-revision.model.js";
import { createAssessmentsService } from "./assessments.service.js";

// ————————————————————————————— Fixtures —————————————————————————————

const OFFERING = "64b000000000000000000001";
const ASSESSMENT = "64b000000000000000000002";
const STUDENT_1 = "64b000000000000000000003";
const STUDENT_2 = "64b000000000000000000004";
const STUDENT_3 = "64b000000000000000000005";
const FACULTY = "64b000000000000000000006";
const TERM = "64b000000000000000000007";
const SECTION = "64b000000000000000000008";
const PROGRAMME = "64b000000000000000000009";
const PUBLISHED_DEFINITION = "64b00000000000000000000a";
const DRAFT_DEFINITION = "64b00000000000000000000b";

const FACULTY_PERMISSIONS: Permission[] = [
  "assessment:read:any",
  "assessment:define",
  "assessment:result:write",
  "assessment:result:publish",
  "assessment:result:correct",
  "assessment:export",
  "report:read",
];
const ADMIN_PERMISSIONS: Permission[] = [
  ...FACULTY_PERMISSIONS,
  "assessment:result:unpublish",
];

function principal(overrides: Partial<{ userId: string; primaryRole: string; permissions: Permission[] }> = {}) {
  return {
    userId: overrides.userId ?? FACULTY,
    sessionId: "session-1",
    roles: [overrides.primaryRole ?? "faculty"],
    primaryRole: overrides.primaryRole ?? "faculty",
    permissions: overrides.permissions ?? FACULTY_PERMISSIONS,
    tokenVersion: 0,
    mustChangePassword: false,
    accountStatus: "active",
  };
}

/** A thenable-lite stand-in for a Mongoose query with the chains this service uses. */
function query<T>(result: T) {
  const q: Record<string, unknown> = {
    lean: vi.fn(async () => result),
  };
  q["sort"] = vi.fn(() => q);
  q["skip"] = vi.fn(() => q);
  q["limit"] = vi.fn(() => q);
  q["populate"] = vi.fn(() => q);
  return q as {
    lean: () => Promise<T>;
    sort: (...args: unknown[]) => unknown;
    skip: (...args: unknown[]) => unknown;
    limit: (...args: unknown[]) => unknown;
    populate: (...args: unknown[]) => unknown;
  };
}

function definitionDocument(overrides: Record<string, unknown> = {}) {
  return {
    _id: ASSESSMENT,
    courseOfferingId: OFFERING,
    sectionId: SECTION,
    termId: TERM,
    programmeId: PROGRAMME,
    componentKey: "ct1",
    type: "ct1",
    title: "Class Test 1",
    sequence: 1,
    maxMarks: 20,
    weightagePercent: 15,
    assessmentDate: null,
    state: "draft",
    instructions: null,
    publishedAt: null,
    publishedByUserId: null,
    resultsVersion: "definition-token",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

function offeringDocument(overrides: Record<string, unknown> = {}) {
  return {
    _id: OFFERING,
    courseId: { _id: "64b00000000000000000000c", code: "CS301", title: "Data Structures" },
    sectionId: { _id: SECTION, name: "A" },
    termId: { _id: TERM, name: "2026-ODD", code: "ODD26" },
    programmeId: PROGRAMME,
    credits: 4,
    status: "active",
    assessmentSchemeOverride: null,
    ...overrides,
  };
}

const noop = (() => undefined) as unknown as RequestHandler;

function makeDeps(overrides: Record<string, unknown> = {}): Deps {
  return {
    env: {
      CACHE_DASHBOARD_STUDENT_TTL_SECONDS: 180,
      CACHE_DASHBOARD_FACULTY_TTL_SECONDS: 120,
    },
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: vi.fn() },
    // `supportsTransactions: false` makes `withTransaction` run the work function
    // directly with a null session, which is what a unit test wants.
    mongo: { supportsTransactions: false },
    cache: {
      getOrLoad: vi.fn(
        async (_key: unknown, options: { load: () => Promise<unknown> }) => ({
          value: await options.load(),
          source: "origin",
          degraded: false,
        }),
      ),
      invalidate: vi.fn(async () => undefined),
      drop: vi.fn(async () => undefined),
    },
    metrics: {},
    audit: {
      record: vi.fn(async () => undefined),
      recordMany: vi.fn(async () => undefined),
      recordStandalone: vi.fn(async () => undefined),
    },
    settings: {
      resolveAssessmentScheme: vi.fn(async () => ({
        scheme: DEFAULT_ASSESSMENT_SCHEME,
        source: "institution",
        schemeId: null,
        schemeName: "Institution default",
      })),
    },
    rateLimiter: {},
    sessions: {},
    authenticate: noop,
    optionalAuth: noop,
    requirePermission: () => noop,
    requireAnyPermission: () => noop,
    requireRole: () => noop,
    requireCsrf: noop,
    idempotency: noop,
    ...overrides,
  } as unknown as Deps;
}

function stubScope(allowed = true): void {
  (FacultyAssignmentModel.exists as Mock).mockResolvedValue(allowed ? { _id: "assignment" } : null);
}

beforeEach(() => {
  vi.clearAllMocks();
  stubScope();
  (CourseOfferingModel.find as Mock).mockImplementation(() => query([offeringDocument()]));
  (CourseOfferingModel.findOne as Mock).mockImplementation(() => query(offeringDocument()));
  (CourseModel.find as Mock).mockImplementation(() => query([]));
  (FacultyAssignmentModel.find as Mock).mockImplementation(() => query([]));
  (EnrolmentModel.find as Mock).mockImplementation(() => query([]));
  (EnrolmentModel.aggregate as Mock).mockResolvedValue([]);
  (EnrolmentModel.countDocuments as Mock).mockResolvedValue(0);
  (StudentProfileModel.findOne as Mock).mockImplementation(() => query(null));
  (StudentProfileModel.find as Mock).mockImplementation(() => query([]));
  (AssessmentDefinitionModel.findOne as Mock).mockImplementation(() => query(definitionDocument()));
  (AssessmentDefinitionModel.find as Mock).mockImplementation(() => query([]));
  (AssessmentDefinitionModel.countDocuments as Mock).mockResolvedValue(0);
  (AssessmentDefinitionModel.updateOne as Mock).mockResolvedValue({ acknowledged: true });
  (AssessmentResultModel.find as Mock).mockImplementation(() => query([]));
  (AssessmentResultModel.findOne as Mock).mockImplementation(() => query(null));
  (AssessmentResultModel.findOneAndUpdate as Mock).mockImplementation(() => query(null));
  (AssessmentResultModel.bulkWrite as Mock).mockResolvedValue({
    upsertedIds: {},
    upsertedCount: 0,
    modifiedCount: 0,
    matchedCount: 0,
  });
  (AssessmentResultModel.updateMany as Mock).mockResolvedValue({ modifiedCount: 0 });
  (AssessmentResultModel.aggregate as Mock).mockResolvedValue([]);
  (AssessmentRevisionModel.create as Mock).mockResolvedValue([]);
  (AssessmentRevisionModel.insertMany as Mock).mockResolvedValue([]);
});

// ————————————————————————————— 1. not_graded is never scored —————————————————————————————

describe("saveResults", () => {
  it("never writes a mark for a not_graded row and rejects a mark supplied with a non-graded status", async () => {
    const service = createAssessmentsService(makeDeps());
    (EnrolmentModel.find as Mock).mockImplementation(() =>
      query([
        { _id: "64b00000000000000000000d", studentUserId: STUDENT_1, courseOfferingId: OFFERING },
        { _id: "64b00000000000000000000e", studentUserId: STUDENT_2, courseOfferingId: OFFERING },
      ]),
    );
    (AssessmentResultModel.find as Mock).mockImplementation(() => query([]));

    const result = await service.saveResults(
      ASSESSMENT,
      {
        mode: "draft",
        records: [
          { studentUserId: STUDENT_1, status: "not_graded", marks: null },
          // A mark attached to a decided status is the failure mode that would turn
          // "not graded" into a silent zero if it were accepted.
          { studentUserId: STUDENT_2, status: "absent", marks: 5 },
        ],
      },
      principal(),
    );

    const operations = (AssessmentResultModel.bulkWrite as Mock).mock.calls[0][0] as Array<{
      updateOne: { update: { $set: Record<string, unknown> } };
    }>;
    expect(operations).toHaveLength(1);
    expect(operations[0]?.updateOne.update.$set["status"]).toBe("not_graded");
    expect(operations[0]?.updateOne.update.$set["marks"]).toBeNull();
    expect(result.saved).toBe(1);
    expect(result.rejected).toEqual([
      expect.objectContaining({ studentUserId: STUDENT_2, code: "INVALID_MARK" }),
    ]);
  });

  // ————————————————————————————— 2. Partial-batch semantics —————————————————————————————

  it("collects per-row rejections instead of failing the batch and reports saved/unchanged", async () => {
    const service = createAssessmentsService(makeDeps());
    (EnrolmentModel.find as Mock).mockImplementation(() =>
      query([
        { _id: "64b00000000000000000000d", studentUserId: STUDENT_1, courseOfferingId: OFFERING },
        { _id: "64b00000000000000000000e", studentUserId: STUDENT_2, courseOfferingId: OFFERING },
      ]),
    );
    // Student 2 already holds exactly the submitted value, so the row is unchanged.
    (AssessmentResultModel.find as Mock).mockImplementation(() =>
      query([
        {
          _id: "64b00000000000000000000f",
          assessmentId: ASSESSMENT,
          studentUserId: STUDENT_2,
          status: "graded",
          marks: 8,
          countsTowardsTotal: true,
          publishedAt: null,
          version: 2,
          revisionCount: 0,
        },
      ]),
    );

    const result = await service.saveResults(
      ASSESSMENT,
      {
        mode: "draft",
        records: [
          { studentUserId: STUDENT_1, status: "graded", marks: 10 },
          { studentUserId: STUDENT_2, status: "graded", marks: 8 },
          { studentUserId: STUDENT_3, status: "graded", marks: 7 },
        ],
      },
      principal(),
    );

    expect(result.saved).toBe(1);
    expect(result.unchanged).toBe(1);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]).toMatchObject({ studentUserId: STUDENT_3, code: "NOT_ENROLLED" });
    // The valid rows were still written: one bad row never discards the batch.
    const operations = (AssessmentResultModel.bulkWrite as Mock).mock.calls[0][0] as unknown[];
    expect(operations).toHaveLength(1);
  });
});

// ————————————————————————————— 3. Published maximum is frozen —————————————————————————————

describe("updateAssessment", () => {
  it("refuses to change the maximum marks of a published assessment", async () => {
    const service = createAssessmentsService(makeDeps());
    (AssessmentDefinitionModel.findOne as Mock).mockImplementation(() =>
      query(definitionDocument({ state: "published", maxMarks: 20 })),
    );

    await expect(
      service.updateAssessment(ASSESSMENT, { maxMarks: 30 }, principal()),
    ).rejects.toMatchObject({ code: "INVALID_STATE_TRANSITION" });

    expect(AssessmentDefinitionModel.updateOne).not.toHaveBeenCalled();
  });
});

// ————————————————————————————— 4. Draft never leaks —————————————————————————————

describe("studentView", () => {
  it("excludes results belonging to a non-published assessment even when the row carries publishedAt", async () => {
    const service = createAssessmentsService(makeDeps());
    (StudentProfileModel.findOne as Mock).mockImplementation(() =>
      query({ userId: STUDENT_1, enrollmentNumber: "BWU/2026/001", fullName: "Asha Sen" }),
    );
    (EnrolmentModel.find as Mock).mockImplementation(() =>
      query([
        {
          _id: "64b000000000000000000010",
          studentUserId: STUDENT_1,
          courseOfferingId: OFFERING,
          termId: TERM,
          status: "active",
        },
      ]),
    );
    (CourseOfferingModel.find as Mock).mockImplementation(() => query([offeringDocument()]));
    // The definition query is deliberately leaky here to prove the service filters
    // on `state` itself rather than trusting the query result.
    (AssessmentDefinitionModel.find as Mock).mockImplementation(() =>
      query([
        definitionDocument({
          _id: PUBLISHED_DEFINITION,
          state: "published",
          publishedAt: new Date("2026-02-01T00:00:00.000Z"),
        }),
        definitionDocument({
          _id: DRAFT_DEFINITION,
          title: "Class Test 2 (draft)",
          state: "draft",
          publishedAt: null,
        }),
      ]),
    );
    (AssessmentResultModel.find as Mock).mockImplementation(() =>
      query([
        {
          _id: "64b000000000000000000011",
          assessmentId: PUBLISHED_DEFINITION,
          studentUserId: STUDENT_1,
          status: "graded",
          marks: 15,
          countsTowardsTotal: true,
          publishedAt: new Date("2026-02-01T00:00:00.000Z"),
          version: 3,
          revisionCount: 0,
        },
        {
          _id: "64b000000000000000000012",
          assessmentId: DRAFT_DEFINITION,
          studentUserId: STUDENT_1,
          status: "graded",
          marks: 18,
          countsTowardsTotal: true,
          // A stale publication stamp from before the withdrawal: not sufficient.
          publishedAt: new Date("2026-01-15T00:00:00.000Z"),
          version: 1,
          revisionCount: 0,
        },
      ]),
    );

    const view = await service.studentView({ studentUserId: STUDENT_1 });

    const assessmentIds = view.offerings.flatMap((offering) =>
      offering.components.flatMap((component) =>
        component.assessments.map((assessment) => assessment.assessmentId),
      ),
    );
    expect(assessmentIds).toContain(PUBLISHED_DEFINITION);
    expect(assessmentIds).not.toContain(DRAFT_DEFINITION);
    expect(view.recentResults.map((result) => result.assessmentId)).toEqual([PUBLISHED_DEFINITION]);
    expect(view.recentResults.map((result) => result.marks)).toEqual([15]);
    expect(view.cached).toBe(false);
  });
});

// ————————————————————————————— 5. Publish confirmation —————————————————————————————

describe("publish", () => {
  it("refuses an incomplete grid without acknowledgement and succeeds with it", async () => {
    const service = createAssessmentsService(makeDeps());
    let state = "draft";
    (AssessmentDefinitionModel.findOne as Mock).mockImplementation(() =>
      query(definitionDocument({ state })),
    );
    (AssessmentDefinitionModel.updateOne as Mock).mockImplementation(
      async (_filter: unknown, update: { $set?: { state?: string } }) => {
        if (update.$set?.state) state = update.$set.state;
        return { acknowledged: true };
      },
    );
    // One row explicitly not graded, and one enrolled student with no row at all.
    (AssessmentResultModel.aggregate as Mock).mockResolvedValue([{ _id: null, total: 2, notGraded: 1 }]);
    (EnrolmentModel.countDocuments as Mock).mockResolvedValue(3);
    (AssessmentResultModel.find as Mock).mockImplementation(() =>
      query([{ studentUserId: STUDENT_1 }, { studentUserId: STUDENT_2 }]),
    );

    await expect(
      service.publish(ASSESSMENT, { acknowledgeIncomplete: false }, principal()),
    ).rejects.toMatchObject({
      code: "ACADEMIC_RULE_VIOLATION",
      details: { incompleteRows: 2 },
    });
    expect(AssessmentDefinitionModel.updateOne).not.toHaveBeenCalled();

    const response = await service.publish(
      ASSESSMENT,
      { acknowledgeIncomplete: true, note: "Mid-term publication" },
      principal(),
    );

    expect(response.incompleteRows).toBe(2);
    expect(response.publishedResults).toBe(2);
    expect(response.notifiedStudents).toBe(0);
    expect(AssessmentDefinitionModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ _id: ASSESSMENT }),
      expect.objectContaining({ $set: expect.objectContaining({ state: "published" }) }),
      expect.anything(),
    );
  });
});

// ————————————————————————————— 6. Corrections keep history —————————————————————————————

describe("correctResult", () => {
  it("appends a revision with the previous and new values and increments revisionCount", async () => {
    const service = createAssessmentsService(makeDeps());
    (AssessmentDefinitionModel.findOne as Mock).mockImplementation(() =>
      query(definitionDocument({ state: "published", maxMarks: 20 })),
    );
    const existing = {
      _id: "64b000000000000000000013",
      assessmentId: ASSESSMENT,
      studentUserId: STUDENT_1,
      status: "graded",
      marks: 12,
      countsTowardsTotal: true,
      publishedAt: new Date("2026-02-01T00:00:00.000Z"),
      version: 3,
      revisionCount: 0,
    };
    (AssessmentResultModel.findOne as Mock).mockImplementation(() => query(existing));
    (AssessmentResultModel.findOneAndUpdate as Mock).mockImplementation(() =>
      query({ ...existing, status: "absent", marks: null, version: 4, revisionCount: 1 }),
    );
    (StudentProfileModel.findOne as Mock).mockImplementation(() =>
      query({ userId: STUDENT_1, enrollmentNumber: "BWU/2026/001", fullName: "Asha Sen" }),
    );

    const result = await service.correctResult(
      ASSESSMENT,
      STUDENT_1,
      { status: "absent", marks: null, reason: "Student was absent", expectedVersion: 3 },
      principal(),
    );

    const revision = (AssessmentRevisionModel.create as Mock).mock.calls[0][0][0];
    /**
     * The identifiers are compared in their stored form. The service converts them to
     * real `ObjectId` values before the write — which is the correct behaviour, because
     * a stored reference must be an ObjectId — so the assertion normalises rather than
     * comparing an ObjectId with the fixture's string.
     */
    expect(String(revision.resultId)).toBe(String(existing._id));
    expect(revision).toMatchObject({
      previousStatus: "graded",
      previousMarks: 12,
      newStatus: "absent",
      newMarks: null,
      wasPublished: true,
    });

    const update = (AssessmentResultModel.findOneAndUpdate as Mock).mock.calls[0][1] as {
      $inc: Record<string, number>;
    };
    expect(update.$inc).toEqual({ version: 1, revisionCount: 1 });
    expect(result.status).toBe("absent");
    expect(result.marks).toBeNull();
    expect(AssessmentResultModel.updateMany).not.toHaveBeenCalled();
  });
});

// ————————————————————————————— 7. Scheme resolution order —————————————————————————————

describe("resolveScheme", () => {
  it("prefers the offering override over the programme/institution scheme", async () => {
    const deps = makeDeps();
    const service = createAssessmentsService(deps);
    const override = {
      components: [
        {
          key: "ct1",
          type: "ct1",
          label: "Departmental CT-1",
          weightagePercent: 25,
          defaultMaxMarks: 25,
          requiredCount: 1,
          bestOfCount: null,
          missingTreatment: "zero",
          requireComplete: false,
        },
      ],
      rounding: "half_up",
      roundingPrecision: 2,
      requireAllComponentsPublished: false,
    };
    (CourseOfferingModel.findOne as Mock).mockImplementation(() =>
      query(offeringDocument({ assessmentSchemeOverride: override })),
    );

    const resolved = await service.resolveScheme(OFFERING);

    expect(resolved.source).toBe("course_offering");
    expect(resolved.fromOfferingOverride).toBe(true);
    expect(resolved.scheme.components[0]?.weightagePercent).toBe(25);
    expect(resolved.scheme.components[0]?.defaultMaxMarks).toBe(25);
    // The programme/institution lookup must not even be consulted.
    expect(deps.settings.resolveAssessmentScheme).not.toHaveBeenCalled();
  });

  it("falls back to the settings service when the offering has no override", async () => {
    const deps = makeDeps();
    const service = createAssessmentsService(deps);

    const resolved = await service.resolveScheme(OFFERING);

    expect(resolved.source).toBe("institution");
    expect(resolved.fromOfferingOverride).toBe(false);
    expect(deps.settings.resolveAssessmentScheme).toHaveBeenCalledWith({
      courseOfferingId: OFFERING,
      programmeId: PROGRAMME,
    });
  });
});
