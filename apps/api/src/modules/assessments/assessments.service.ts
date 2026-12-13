import { Types, type PipelineStage } from "mongoose";

import {
  assessmentSchemeSchema,
  type AssessmentDefinitionDto,
  type AssessmentResultDto,
  type AssessmentResultsSummary,
  type AssessmentRevisionDto,
  type AssessmentScheme,
  type CorrectAssessmentResultRequest,
  type CourseAssessmentReport,
  type CreateAssessmentRequest,
  type ListAssessmentsQuery,
  type ListQuery,
  type MarkEntry,
  type MarksGrid,
  type MarksGridRow,
  type NamedRefDto,
  type Permission,
  type PolicyScope,
  type PublishAssessmentRequest,
  type PublishAssessmentResponse,
  type ResultStatus,
  type SaveAssessmentResultsRequest,
  type SaveAssessmentResultsResponse,
  type StudentAssessmentsResponse,
  type StudentOfferingAssessments,
  type UnpublishAssessmentRequest,
  type UpdateAssessmentRequest,
} from "@ams/contracts";
import {
  aggregateInternalTotal,
  findComponentForType,
  validateMark,
  type AggregationOutcome,
  type AssessmentResultInput,
} from "@ams/domain";

import { assessmentDomains, CACHE_GROUPS, type InvalidationPlan } from "../../infra/cache/domains.js";
import { COLLECTIONS } from "../../infra/db/schema-conventions.js";
import {
  academicRuleViolation,
  conflict,
  referentialIntegrity,
  duplicateRecord,
  invalidStateTransition,
  notFound,
  permissionDenied,
  scopeDenied,
  validationError,
} from "../../infra/errors/app-error.js";
import { withTransaction } from "../../infra/mongo.js";
import { toCalendarDate, toId, toIdOrNull, toIso } from "../../infra/serialisation.js";
import type { AuthenticatedPrincipal } from "../../types/express.js";
import { diffFields, type AuditChange } from "../audit/audit.service.js";
import { FacultyAssignmentModel } from "../assignments/faculty-assignment.model.js";
import { CourseModel } from "../courses/course.model.js";
import { CourseOfferingModel } from "../courses/course-offering.model.js";
import { EnrolmentModel } from "../enrolments/enrolment.model.js";
import type { Deps } from "../module-deps.js";
import { StudentProfileModel } from "../users/student-profile.model.js";

import { AssessmentDefinitionModel, newResultsVersion } from "./assessment-definition.model.js";
import { AssessmentResultModel } from "./assessment-result.model.js";
import type { AssessmentRevisionFields } from "./assessment-revision.model.js";
import { AssessmentRevisionModel } from "./assessment-revision.model.js";
import {
  toAssessmentDefinitionDto,
  toAssessmentResultDto,
  toAssessmentRevisionDto,
  toInternalTotal,
  toMarksGrid,
  toMarksGridRow,
  toRecentStudentAssessmentResult,
  toStudentAssessmentResult,
  toStudentAssessmentsResponse,
  toStudentComponentView,
  toStudentOfferingAssessments,
  type AssessmentDefinitionLike,
  type AssessmentOfferingContext,
  type AssessmentResultLike,
  type StudentAssessmentResultDto,
} from "./assessments.serialiser.js";

/**
 * Internal assessment service (CT-1, CT-2 and assignments).
 *
 * This module owns the *workflow* around marks — who may define an assessment, who
 * may enter marks, when a mark becomes visible, and how a correction is recorded.
 * It owns none of the *arithmetic*: every weighting, best-of and rounding decision
 * is delegated to `@ams/domain`. That split is deliberate. A total shown on a
 * student's page, on a faculty report and in an export must be the same number, and
 * the only way to guarantee that is for all three to call the same function.
 *
 * Three rules shape the code below:
 *
 *  1. **`not_graded` is never zero.** A row whose status is `not_graded` has its
 *     mark nulled, is excluded from the denominator by the domain layer and makes
 *     its component incomplete. A batch save therefore reports a *provisional*
 *     summary rather than pretending the class scored zero on work nobody marked.
 *
 *  2. **Publication is an explicit transition.** Results inherit visibility from
 *     the definition. Draft state never reaches a student read path, and the
 *     student-view cache re-validates publication at read time so a withdrawn
 *     publication cannot leak from a warm entry.
 *
 *  3. **A batch is not all-or-nothing at the row level.** Spreadsheet entry is the
 *     primary workflow; one malformed row must not discard the other 119. Invalid
 *     rows are collected into `rejected[]` and everything that validates is written.
 */

// ————————————————————————————— Public types —————————————————————————————

export interface Paginated<T> {
  readonly items: T[];
  readonly total: number;
}

export interface ResolvedScheme {
  readonly scheme: AssessmentScheme;
  readonly source: PolicyScope;
  readonly schemeId: string | null;
  readonly schemeName: string;
  /** True when the offering carried its own embedded scheme. */
  readonly fromOfferingOverride: boolean;
}

export interface InternalTotalRow {
  readonly studentUserId: string;
  readonly enrollmentNumber: string;
  readonly fullName: string;
  readonly achieved: number | null;
  readonly maximum: number;
  readonly percentage: number | null;
  readonly isComplete: boolean;
}

/**
 * Everything the notification fan-out needs after a publication.
 *
 * The assessments module deliberately does **not** write notifications: delivery,
 * preferences and rate limiting belong to the support/notification module. It
 * exposes this summary (via `publishedAssessmentSummary`) so the caller can enqueue
 * an `assessment_published` intent for `studentUserIds` without re-deriving the
 * audience from the results collection.
 */
export interface PublishedAssessmentSummary {
  readonly assessmentId: string;
  readonly offeringId: string;
  readonly termId: string;
  readonly sectionId: string;
  readonly programmeId: string;
  readonly componentKey: string | null;
  readonly type: string;
  readonly title: string;
  readonly sequence: number;
  readonly maxMarks: number;
  readonly publishedAt: string | null;
  readonly studentUserIds: readonly string[];
}

export interface AssessmentsService {
  resolveScheme(offeringId: string): Promise<ResolvedScheme>;

  createAssessment(
    input: CreateAssessmentRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<AssessmentDefinitionDto>;
  getAssessment(id: string, principal: AuthenticatedPrincipal): Promise<AssessmentDefinitionDto>;
  updateAssessment(
    id: string,
    input: UpdateAssessmentRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<AssessmentDefinitionDto>;
  archiveAssessment(id: string, principal: AuthenticatedPrincipal): Promise<void>;
  listAssessments(
    query: ListAssessmentsQuery,
    principal: AuthenticatedPrincipal,
  ): Promise<Paginated<AssessmentDefinitionDto>>;

  getMarksGrid(assessmentId: string, principal: AuthenticatedPrincipal): Promise<MarksGrid>;
  saveResults(
    assessmentId: string,
    input: SaveAssessmentResultsRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<SaveAssessmentResultsResponse>;

  publish(
    assessmentId: string,
    input: PublishAssessmentRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<PublishAssessmentResponse>;
  unpublish(
    assessmentId: string,
    input: UnpublishAssessmentRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<AssessmentDefinitionDto>;

  correctResult(
    assessmentId: string,
    studentUserId: string,
    input: CorrectAssessmentResultRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<AssessmentResultDto>;
  listRevisions(
    assessmentId: string,
    query: ListQuery,
    principal?: AuthenticatedPrincipal,
  ): Promise<Paginated<AssessmentRevisionDto>>;

  studentView(query: {
    readonly studentUserId: string;
    readonly termId?: string;
    readonly courseOfferingId?: string;
  }): Promise<StudentAssessmentsResponse>;
  studentOfferingView(query: {
    readonly studentUserId: string;
    readonly courseOfferingId: string;
  }): Promise<StudentOfferingAssessments>;

  offeringReport(
    offeringId: string,
    principal: AuthenticatedPrincipal,
  ): Promise<CourseAssessmentReport>;
  /** Batched helper shared with the reports and dashboard modules. */
  internalTotalsFor(
    offeringId: string,
    studentUserIds: readonly string[],
  ): Promise<InternalTotalRow[]>;
  exportMarks(
    offeringId: string,
    principal: AuthenticatedPrincipal,
  ): Promise<{ fileName: string; csv: string }>;

  publishedAssessmentSummary(
    assessmentId: string,
  ): Promise<PublishedAssessmentSummary | null>;
}

// ————————————————————————————— Internal shapes —————————————————————————————

const DEFINITION_RESOURCE = "assessment_definition";
const RESULT_RESOURCE = "assessment_result";
/** Faculty-facing grid: short enough that a committed change is never stale for long. */
const GRID_TTL_SECONDS = 30;
const STUDENT_VIEW_FALLBACK_TTL_SECONDS = 180;

const EMPTY_SUMMARY: AssessmentResultsSummary = {
  total: 0,
  graded: 0,
  absent: 0,
  notSubmitted: 0,
  notGraded: 0,
  average: null,
  highest: null,
  lowest: null,
  completionPercentage: null,
};

/** Loose shape of a `.lean()`ed offering; populated references are optional. */
interface OfferingRaw {
  readonly _id: unknown;
  readonly courseId?: unknown;
  readonly sectionId?: unknown;
  readonly termId?: unknown;
  readonly programmeId?: unknown;
  readonly credits?: number;
  readonly status?: string;
  readonly assessmentSchemeOverride?: unknown;
  readonly sectionName?: string;
  readonly termName?: string;
  readonly [key: string]: unknown;
}

interface OfferingRow extends AssessmentOfferingContext {
  /** Redeclared as required: a loaded offering always has credits. */
  readonly credits: number;
  readonly objectId: Types.ObjectId;
  readonly courseId: Types.ObjectId | null;
  readonly sectionId: Types.ObjectId | null;
  readonly termId: Types.ObjectId | null;
  readonly programmeId: Types.ObjectId | null;
  readonly assessmentSchemeOverride: unknown;
  readonly termRef: NamedRefDto | null;
}

interface SchemeSource {
  readonly id: string;
  readonly programmeId?: unknown;
  readonly assessmentSchemeOverride?: unknown;
}

/**
 * A `.lean()`ed assessment definition.
 *
 * The identifier fields are typed as `Types.ObjectId` rather than `unknown` so that
 * they can be used directly in an indexed filter: an `unknown` here silently
 * degrades every downstream query to the untyped fallback overload, which is how a
 * filter on a non-existent field can type-check.
 */
interface DefinitionRow extends AssessmentDefinitionLike {
  readonly _id: Types.ObjectId;
  readonly resultsVersion?: string;
  readonly courseOfferingId: Types.ObjectId;
  readonly termId: Types.ObjectId;
  readonly sectionId: Types.ObjectId;
  readonly programmeId: Types.ObjectId;
}

interface ResultRow extends AssessmentResultLike {
  readonly _id: Types.ObjectId;
  readonly assessmentId: Types.ObjectId;
  readonly studentUserId: Types.ObjectId;
  readonly courseOfferingId?: Types.ObjectId;
  readonly enrolmentId?: Types.ObjectId;
}

interface EnrolmentRow {
  readonly _id: Types.ObjectId;
  readonly studentUserId: unknown;
  readonly courseOfferingId?: unknown;
}

interface ProfileRow {
  readonly _id?: unknown;
  readonly userId?: unknown;
  readonly enrollmentNumber?: string;
  readonly fullName?: string;
}

interface TallyDocument {
  readonly _id?: unknown;
  readonly total?: number;
  readonly graded?: number;
  readonly absent?: number;
  readonly notSubmitted?: number;
  readonly notGraded?: number;
  readonly average?: number | null;
  readonly highest?: number | null;
  readonly lowest?: number | null;
}


// ————————————————————————————— Small helpers —————————————————————————————

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function isAdmin(principal: AuthenticatedPrincipal): boolean {
  return principal.primaryRole === "admin" || principal.roles.includes("admin");
}

function actorOf(principal: AuthenticatedPrincipal) {
  return { userId: principal.userId, role: principal.primaryRole, name: null };
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: number }).code === 11000
  );
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function objectId(value: unknown): Types.ObjectId {
  return value instanceof Types.ObjectId ? value : new Types.ObjectId(toId(value));
}

function optionalObjectId(value: unknown): Types.ObjectId | null {
  const id = toIdOrNull(value);
  return id === null ? null : new Types.ObjectId(id);
}

function isValidObjectId(value: unknown): boolean {
  const id = toIdOrNull(value);
  return id !== null && Types.ObjectId.isValid(id);
}

/** Reads a string property from a possibly-populated reference. */
function refString(value: unknown, key: string): string | null {
  if (!value || typeof value !== "object") return null;
  const candidate = (value as Record<string, unknown>)[key];
  return typeof candidate === "string" && candidate.length > 0 ? candidate : null;
}

function completionPercentage(graded: number, notGraded: number): number | null {
  const denominator = graded + notGraded;
  return denominator > 0 ? round2((graded / denominator) * 100) : null;
}

/** Summary computed in JavaScript from already-loaded rows (grid, save, publish). */
function summariseResults(
  rows: readonly { readonly status: string; readonly marks?: number | null }[],
): AssessmentResultsSummary {
  let graded = 0;
  let absent = 0;
  let notSubmitted = 0;
  let notGraded = 0;
  const marks: number[] = [];
  for (const row of rows) {
    switch (row.status) {
      case "graded":
        graded += 1;
        if (typeof row.marks === "number" && Number.isFinite(row.marks)) marks.push(row.marks);
        break;
      case "absent":
        absent += 1;
        break;
      case "not_submitted":
        notSubmitted += 1;
        break;
      default:
        notGraded += 1;
    }
  }
  return {
    total: rows.length,
    graded,
    absent,
    notSubmitted,
    notGraded,
    average:
      marks.length > 0 ? round2(marks.reduce((sum, mark) => sum + mark, 0) / marks.length) : null,
    highest: marks.length > 0 ? Math.max(...marks) : null,
    lowest: marks.length > 0 ? Math.min(...marks) : null,
    completionPercentage: completionPercentage(graded, notGraded),
  };
}

/** Summary assembled from one `$group` row. */
function summaryFromTally(tally: TallyDocument | undefined): AssessmentResultsSummary {
  if (!tally) return EMPTY_SUMMARY;
  const graded = tally.graded ?? 0;
  const notGraded = tally.notGraded ?? 0;
  const average = tally.average ?? null;
  return {
    total: tally.total ?? 0,
    graded,
    absent: tally.absent ?? 0,
    notSubmitted: tally.notSubmitted ?? 0,
    notGraded,
    average: average === null ? null : round2(average),
    highest: tally.highest ?? null,
    lowest: tally.lowest ?? null,
    completionPercentage: completionPercentage(graded, notGraded),
  };
}

/** The `$group` stage shared by the list, report and publish tallies. */
function statusTallyGroup(): PipelineStage.Group {
  return {
    $group: {
      _id: "$assessmentId",
      total: { $sum: 1 },
      graded: { $sum: { $cond: [{ $eq: ["$status", "graded"] }, 1, 0] } },
      absent: { $sum: { $cond: [{ $eq: ["$status", "absent"] }, 1, 0] } },
      notSubmitted: { $sum: { $cond: [{ $eq: ["$status", "not_submitted"] }, 1, 0] } },
      notGraded: { $sum: { $cond: [{ $eq: ["$status", "not_graded"] }, 1, 0] } },
      average: { $avg: { $cond: [{ $eq: ["$status", "graded"] }, "$marks", null] } },
      highest: { $max: { $cond: [{ $eq: ["$status", "graded"] }, "$marks", null] } },
      lowest: { $min: { $cond: [{ $eq: ["$status", "graded"] }, "$marks", null] } },
    },
  };
}

function invalidationCount(plan: InvalidationPlan): number {
  return (plan.groups?.length ?? 0) + (plan.domains?.length ?? 0);
}

// ————————————————————————————— Service —————————————————————————————

export function createAssessmentsService(deps: Deps): AssessmentsService {
  const logger = deps.logger;

  // ————————————————————— Scope and permission —————————————————————

  /**
   * Resource scope for a course offering. Holding `assessment:result:write` says
   * "may enter marks"; it does not say "may enter marks *here*". Only an active
   * faculty assignment on the offering (or the administrator role) satisfies the
   * second check. Skipping it is the classic broken-access-control bug.
   */
  async function assertInstructorScope(
    principal: AuthenticatedPrincipal,
    offeringId: string,
  ): Promise<void> {
    if (isAdmin(principal)) return;
    const assignment = await FacultyAssignmentModel.exists({
      courseOfferingId: objectId(offeringId),
      facultyUserId: objectId(principal.userId),
      isActive: true,
    });
    if (!assignment) throw scopeDenied("You are not assigned to teach this course offering");
  }

  function assertPermission(principal: AuthenticatedPrincipal, permission: Permission): void {
    if (!principal.permissions.includes(permission)) throw permissionDenied(permission);
  }

  // ————————————————————— Offering / scheme resolution —————————————————————

  /**
   * Resolution order for the assessment scheme is:
   *
   *     course offering override  →  programme scheme  →  institution scheme
   *
   * The offering's embedded `assessmentSchemeOverride` wins because it is the most
   * specific statement an institution can make about one class. Everything after
   * that is delegated to `deps.settings.resolveAssessmentScheme`, which already
   * implements programme-then-institution lookup, so there is exactly one
   * implementation of the cascade and a number cannot differ between screens.
   */
  async function resolveSchemeFor(offering: SchemeSource): Promise<ResolvedScheme> {
    const override = offering.assessmentSchemeOverride;
    if (override && typeof override === "object") {
      return {
        scheme: assessmentSchemeSchema.parse(override),
        source: "course_offering",
        schemeId: null,
        schemeName: "Course offering override",
        fromOfferingOverride: true,
      };
    }
    const resolved = await deps.settings.resolveAssessmentScheme({
      courseOfferingId: offering.id,
      programmeId: toIdOrNull(offering.programmeId),
    });
    return {
      scheme: resolved.scheme,
      source: resolved.source,
      schemeId: resolved.schemeId,
      schemeName: resolved.schemeName,
      fromOfferingOverride: false,
    };
  }

  async function resolveScheme(offeringId: string): Promise<ResolvedScheme> {
    const offering = (await CourseOfferingModel.findOne({ _id: offeringId }).lean()) as OfferingRaw | null;
    if (!offering) throw notFound("Course offering", offeringId);
    return resolveSchemeFor({
      id: toId(offering._id),
      programmeId: offering.programmeId,
      assessmentSchemeOverride: offering.assessmentSchemeOverride,
    });
  }

  /**
   * Loads offering display context for a set of offerings in a bounded number of
   * queries: one `$in` find, plus one course lookup only when a reference was not
   * populated. Never one query per row.
   */
  async function loadOfferingContexts(
    offeringIds: readonly string[],
  ): Promise<Map<string, OfferingRow>> {
    const unique = [...new Set(offeringIds.filter((id) => id.length > 0))];
    if (unique.length === 0) return new Map();
    const rows = (await CourseOfferingModel.find({
      _id: { $in: unique.map((id) => new Types.ObjectId(id)) },
    })
      .populate([
        { path: "courseId", select: "code title" },
        { path: "sectionId", select: "name code" },
        { path: "termId", select: "name code" },
      ])
      .lean()) as unknown as OfferingRaw[];

    // Fallback for deployments where the refs were not registered: fetch course
    // codes and titles from the catalogue in one query rather than per row.
    const missingCourseIds = rows
      .filter((row) => refString(row.courseId, "code") === null && isValidObjectId(row.courseId))
      .map((row) => objectId(row.courseId));
    const courseFallback = new Map<string, { code: string; title: string }>();
    if (missingCourseIds.length > 0) {
      const courses = (await CourseModel.find(
        { _id: { $in: missingCourseIds } },
        { code: 1, title: 1 },
      ).lean()) as Array<{ _id: unknown; code?: string; title?: string }>;
      for (const course of courses) {
        courseFallback.set(toId(course._id), {
          code: course.code ?? "",
          title: course.title ?? "",
        });
      }
    }

    const result = new Map<string, OfferingRow>();
    for (const row of rows) {
      const id = toId(row._id);
      const courseId = optionalObjectId(row.courseId);
      const fallback = courseId ? courseFallback.get(courseId.toHexString()) : undefined;
      const termName = refString(row.termId, "name");
      const termRef: NamedRefDto | null =
        termName === null
          ? null
          : { id: toId(row.termId), code: refString(row.termId, "code") ?? "", name: termName };
      result.set(id, {
        id,
        objectId: objectId(row._id),
        courseId,
        sectionId: optionalObjectId(row.sectionId),
        termId: optionalObjectId(row.termId),
        programmeId: optionalObjectId(row.programmeId),
        assessmentSchemeOverride: row.assessmentSchemeOverride ?? null,
        courseCode: refString(row.courseId, "code") ?? fallback?.code ?? "",
        courseTitle: refString(row.courseId, "title") ?? fallback?.title ?? "",
        sectionName:
          refString(row.sectionId, "name") ??
          (typeof row.sectionName === "string" ? row.sectionName : ""),
        termName: termName ?? (typeof row.termName === "string" ? row.termName : ""),
        termRef,
        credits: typeof row.credits === "number" ? row.credits : 0,
      });
    }
    return result;
  }

  async function loadOfferingContext(offeringId: string): Promise<OfferingRow> {
    const map = await loadOfferingContexts([offeringId]);
    const offering = map.get(offeringId);
    if (!offering) throw notFound("Course offering", offeringId);
    return offering;
  }

  async function loadDefinitionOrThrow(assessmentId: string): Promise<DefinitionRow> {
    const definition = (await AssessmentDefinitionModel.findOne({
      _id: assessmentId,
    }).lean()) as DefinitionRow | null;
    if (!definition) throw notFound("Assessment", assessmentId);
    return definition;
  }

  /** Single-assessment summary; index `{ assessmentId: 1, status: 1 }`. */
  async function summaryForAssessment(assessmentId: Types.ObjectId): Promise<AssessmentResultsSummary> {
    const rows = (await AssessmentResultModel.find(
      { assessmentId },
      { status: 1, marks: 1 },
    ).lean()) as Array<{ status: string; marks?: number | null }>;
    return summariseResults(rows);
  }

  function offeringContextOf(offering: OfferingRow): AssessmentOfferingContext {
    return {
      id: offering.id,
      courseCode: offering.courseCode,
      courseTitle: offering.courseTitle,
      sectionName: offering.sectionName,
      termName: offering.termName,
      credits: offering.credits,
    };
  }

  // ————————————————————— Cache invalidation —————————————————————

  async function invalidate(plan: InvalidationPlan): Promise<void> {
    await deps.cache.invalidate(plan);
  }

  function offeringListDomain(offeringId: string) {
    return { group: CACHE_GROUPS.assessments, domain: assessmentDomains.listForOffering(offeringId) };
  }

  function gridDomain(assessmentId: string) {
    return {
      group: CACHE_GROUPS.assessments,
      domain: assessmentDomains.gridForAssessment(assessmentId),
    };
  }

  /**
   * Everything a marks write can affect: the grid, the offering's assessment list,
   * each affected student's own view, and the dashboard/report aggregates that
   * embed an internal total.
   */
  function studentVisibleDomains(studentUserIds: readonly string[]) {
    return studentUserIds.flatMap((studentUserId) => [
      { group: CACHE_GROUPS.assessments, domain: assessmentDomains.studentView(studentUserId) },
      { group: CACHE_GROUPS.dashboards, domain: `student:${studentUserId}` },
    ]);
  }

  // ————————————————————— Create / read / update / archive —————————————————————

  async function createAssessment(
    input: CreateAssessmentRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<AssessmentDefinitionDto> {
    const offering = await loadOfferingContext(input.courseOfferingId);
    await assertInstructorScope(principal, offering.id);
    const resolved = await resolveSchemeFor(offering);

    /**
     * The scheme is the authority on the maximum and the weightage. A hand-typed
     * maximum that silently disagrees with the institution's scheme would make one
     * student's "17 / 20" mean something different from their classmate's.
     */
    const component = findComponentForType(resolved.scheme, input.type, input.componentKey ?? null);
    const requestedMax = (input as { maxMarks?: number }).maxMarks;
    const maxMarks = requestedMax ?? component?.defaultMaxMarks;
    if (typeof maxMarks !== "number" || !(maxMarks > 0)) {
      throw academicRuleViolation(
        "This course's assessment scheme has no component of this type, so an explicit maximum mark is required",
        { type: input.type, componentKey: input.componentKey ?? null },
      );
    }
    const weightagePercent =
      input.weightagePercent !== undefined
        ? input.weightagePercent
        : (component?.weightagePercent ?? null);

    const sectionId = offering.sectionId;
    const termId = offering.termId;
    const programmeId = offering.programmeId;
    if (!sectionId || !termId || !programmeId) {
      throw referentialIntegrity(
        "This course offering is missing its section, term or programme and cannot carry assessments",
      );
    }

    let created: AssessmentDefinitionLike;
    try {
      created = await AssessmentDefinitionModel.create({
        courseOfferingId: offering.objectId,
        sectionId,
        termId,
        programmeId,
        componentKey: component?.key ?? input.componentKey ?? null,
        type: input.type,
        title: input.title.trim(),
        sequence: input.sequence,
        maxMarks,
        weightagePercent,
        assessmentDate: input.assessmentDate
          ? new Date(`${input.assessmentDate}T00:00:00.000Z`)
          : null,
        state: "draft",
        instructions: input.instructions ?? null,
        resultsVersion: newResultsVersion(),
        createdBy: principal.userId,
        updatedBy: principal.userId,
      });
    } catch (error) {
      // The unique { courseOfferingId, type, sequence } index is the real guard; the
      // service translates its error into something a faculty member can act on.
      if (isDuplicateKeyError(error)) {
        throw duplicateRecord(
          `This course already has a ${input.type.toUpperCase()} slot numbered ${input.sequence}`,
          { courseOfferingId: offering.id, type: input.type, sequence: input.sequence },
        );
      }
      throw error;
    }

    await deps.audit.record({
      action: "assessment.created",
      resourceType: DEFINITION_RESOURCE,
      resourceId: toId(created._id),
      resourceLabel: created.title,
      actor: actorOf(principal),
      changes: diffFields(
        {},
        {
          title: created.title,
          type: created.type,
          sequence: created.sequence,
          maxMarks: created.maxMarks,
          weightagePercent: created.weightagePercent ?? null,
        },
      ),
    });

    // The write has committed; only now is the cache invalidated.
    await invalidate({
      groups: [CACHE_GROUPS.assessments, CACHE_GROUPS.dashboards],
      domains: [offeringListDomain(offering.id)],
    });

    return toAssessmentDefinitionDto(created, {
      offering: offeringContextOf(offering),
      scheme: resolved.scheme,
      resultsSummary: EMPTY_SUMMARY,
    });
  }

  async function getAssessment(
    id: string,
    principal: AuthenticatedPrincipal,
  ): Promise<AssessmentDefinitionDto> {
    const definition = await loadDefinitionOrThrow(id);
    const offering = await loadOfferingContext(toId(definition.courseOfferingId));
    await assertInstructorScope(principal, offering.id);
    const resolved = await resolveSchemeFor(offering);
    return toAssessmentDefinitionDto(definition, {
      offering: offeringContextOf(offering),
      scheme: resolved.scheme,
      resultsSummary: await summaryForAssessment(definition._id),
    });
  }

  async function updateAssessment(
    id: string,
    input: UpdateAssessmentRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<AssessmentDefinitionDto> {
    const definition = await loadDefinitionOrThrow(id);
    const offering = await loadOfferingContext(toId(definition.courseOfferingId));
    await assertInstructorScope(principal, offering.id);

    if (definition.state === "archived") {
      throw invalidStateTransition("An archived assessment cannot be edited");
    }

    /**
     * A published maximum must not move. Every mark already shown to students was
     * entered against the old maximum, so changing it would retroactively
     * reinterpret them (a 15/20 becomes a 15/30 without anyone touching a mark).
     * Withdrawal is an administrator-only, audited action, which is the correct
     * amount of friction for redefining what a published mark means.
     */
    if (
      definition.state === "published" &&
      input.maxMarks !== undefined &&
      input.maxMarks !== definition.maxMarks
    ) {
      throw invalidStateTransition(
        "The maximum marks of a published assessment cannot be changed: every mark already shown to students was entered against the current maximum. Withdraw the publication first.",
      );
    }

    const patch: Record<string, unknown> = {};
    if (input.title !== undefined) patch.title = input.title.trim();
    if (input.maxMarks !== undefined) patch.maxMarks = input.maxMarks;
    if (input.weightagePercent !== undefined) patch.weightagePercent = input.weightagePercent;
    if (input.assessmentDate !== undefined) {
      patch.assessmentDate = input.assessmentDate
        ? new Date(`${input.assessmentDate}T00:00:00.000Z`)
        : null;
    }
    if (input.instructions !== undefined) patch.instructions = input.instructions;

    if (Object.keys(patch).length === 0) {
      const current = await resolveSchemeFor(offering);
      return toAssessmentDefinitionDto(definition, {
        offering: offeringContextOf(offering),
        scheme: current.scheme,
        resultsSummary: await summaryForAssessment(definition._id),
      });
    }

    const changes: AuditChange[] = diffFields(
      {
        title: definition.title,
        maxMarks: definition.maxMarks,
        weightagePercent: definition.weightagePercent ?? null,
        assessmentDate: toCalendarDate(definition.assessmentDate ?? null),
        instructions: definition.instructions ?? null,
      },
      {
        ...patch,
        assessmentDate:
          patch.assessmentDate instanceof Date
            ? toCalendarDate(patch.assessmentDate)
            : patch.assessmentDate,
      },
    );

    const set: Record<string, unknown> = { ...patch, updatedBy: principal.userId };
    if (patch.maxMarks !== undefined && patch.maxMarks !== definition.maxMarks) {
      // A maximum change invalidates any grid a client is holding.
      set.resultsVersion = newResultsVersion();
    }

    await AssessmentDefinitionModel.updateOne({ _id: definition._id }, { $set: set });

    await deps.audit.record({
      action: "assessment.updated",
      resourceType: DEFINITION_RESOURCE,
      resourceId: id,
      resourceLabel: definition.title,
      actor: actorOf(principal),
      changes,
    });

    await invalidate({
      groups: [CACHE_GROUPS.assessments, CACHE_GROUPS.dashboards],
      domains: [offeringListDomain(offering.id), gridDomain(id)],
    });

    const updated = await loadDefinitionOrThrow(id);
    const resolved = await resolveSchemeFor(offering);
    return toAssessmentDefinitionDto(updated, {
      offering: offeringContextOf(offering),
      scheme: resolved.scheme,
      resultsSummary: await summaryForAssessment(updated._id),
    });
  }

  async function archiveAssessment(id: string, principal: AuthenticatedPrincipal): Promise<void> {
    const definition = await loadDefinitionOrThrow(id);
    const offering = await loadOfferingContext(toId(definition.courseOfferingId));
    await assertInstructorScope(principal, offering.id);

    if (definition.state === "published") {
      throw invalidStateTransition(
        "A published assessment cannot be archived. Withdraw the publication first so students do not keep seeing a withdrawn record.",
      );
    }
    if (definition.state === "archived") {
      throw invalidStateTransition("This assessment is already archived");
    }

    await AssessmentDefinitionModel.updateOne(
      { _id: definition._id },
      {
        $set: {
          state: "archived",
          archivedAt: new Date(),
          archiveReason: "Archived by an instructor",
          updatedBy: principal.userId,
        },
      },
    );

    await deps.audit.record({
      action: "assessment.archived",
      resourceType: DEFINITION_RESOURCE,
      resourceId: id,
      resourceLabel: definition.title,
      actor: actorOf(principal),
      changes: [{ field: "state", before: definition.state, after: "archived" }],
    });

    await invalidate({
      groups: [CACHE_GROUPS.assessments, CACHE_GROUPS.dashboards],
      domains: [offeringListDomain(offering.id), gridDomain(id)],
    });
  }

  // ————————————————————— Listing —————————————————————

  async function listAssessments(
    query: ListAssessmentsQuery,
    principal: AuthenticatedPrincipal,
  ): Promise<Paginated<AssessmentDefinitionDto>> {
    const filter: Record<string, unknown> = {};
    if (query.courseOfferingId) filter.courseOfferingId = new Types.ObjectId(query.courseOfferingId);
    if (query.termId) filter.termId = new Types.ObjectId(query.termId);
    if (query.type) filter.type = query.type;
    if (query.state) filter.state = query.state;
    if (query.search) filter.title = { $regex: escapeRegex(query.search), $options: "i" };

    /**
     * `mine` restricts the result set to offerings the caller actively teaches. The
     * assignment collection holds `{ facultyUserId, isActive }`, so this is one
     * bounded query rather than a filter per assessment.
     */
    if (query.mine) {
      const assignments = (await FacultyAssignmentModel.find(
        { facultyUserId: objectId(principal.userId), isActive: true },
        { courseOfferingId: 1 },
      ).lean()) as Array<{ courseOfferingId?: unknown }>;
      const mineIds = assignments
        .map((assignment) => toId(assignment.courseOfferingId))
        .filter((id) => id.length > 0);
      if (mineIds.length === 0) return { items: [], total: 0 };
      if (query.courseOfferingId) {
        if (!mineIds.includes(query.courseOfferingId)) return { items: [], total: 0 };
      } else {
        filter.courseOfferingId = { $in: mineIds.map((id) => new Types.ObjectId(id)) };
      }
    }

    /**
     * `incompleteOnly` is resolved with ONE aggregation over the results collection
     * (index `{ courseOfferingId: 1, status: 1 }` when an offering filter is present,
     * otherwise `{ assessmentId: 1, status: 1 }` for the status predicate), never
     * with a per-assessment count.
     */
    if (query.incompleteOnly) {
      const match: Record<string, unknown> = { status: "not_graded" };
      if (query.courseOfferingId) match.courseOfferingId = new Types.ObjectId(query.courseOfferingId);
      if (query.termId) match.termId = new Types.ObjectId(query.termId);
      const incomplete = await AssessmentResultModel.aggregate<{ _id: unknown }>([
        { $match: match },
        { $group: { _id: "$assessmentId" } },
      ]);
      const ids = incomplete.map((row) => row._id).filter((id) => id !== null);
      if (ids.length === 0) return { items: [], total: 0 };
      filter._id = { $in: ids };
    }

    const sort: Record<string, 1 | -1> = {
      [query.sortBy]: query.sortDir === "asc" ? 1 : -1,
      _id: 1,
    };
    const skip = (query.page - 1) * query.pageSize;

    const [total, definitions] = await Promise.all([
      AssessmentDefinitionModel.countDocuments(filter),
      AssessmentDefinitionModel.find(filter).sort(sort).skip(skip).limit(query.pageSize).lean(),
    ]);

    if (definitions.length === 0) return { items: [], total };

    const rows = definitions as DefinitionRow[];
    const assessmentIds = rows.map((definition) => definition._id);
    const offeringIds = [...new Set(rows.map((definition) => toId(definition.courseOfferingId)))];

    /**
     * ONE aggregation produces the summary for every assessment on the page: group
     * by assessment id and count each status; `$avg`/`$max`/`$min` run over graded
     * marks only because the other statuses project `null`, which those operators
     * ignore. Index: `{ assessmentId: 1, status: 1 }`.
     */
    const [tallies, offerings] = await Promise.all([
      AssessmentResultModel.aggregate<TallyDocument>([
        { $match: { assessmentId: { $in: assessmentIds } } },
        statusTallyGroup(),
      ]),
      loadOfferingContexts(offeringIds),
    ]);

    const tallyByAssessment = new Map<string, AssessmentResultsSummary>(
      tallies.map((tally) => [toId(tally._id), summaryFromTally(tally)]),
    );

    // Resolve the scheme once per distinct offering (bounded by the page size).
    const schemeByOffering = new Map<string, ResolvedScheme>();
    await Promise.all(
      [...offerings.values()].map(async (offering) => {
        schemeByOffering.set(offering.id, await resolveSchemeFor(offering));
      }),
    );

    const items = rows.map((definition) => {
      const offeringId = toId(definition.courseOfferingId);
      const offering = offerings.get(offeringId) ?? fallbackOffering(offeringId);
      return toAssessmentDefinitionDto(definition, {
        offering: offeringContextOf(offering),
        scheme: schemeByOffering.get(offeringId)?.scheme ?? null,
        resultsSummary: tallyByAssessment.get(toId(definition._id)) ?? EMPTY_SUMMARY,
      });
    });

    return { items, total };
  }

  /**
   * Defensive placeholder for an offering row that was removed after its
   * assessments were created. Empty display strings keep the list usable instead of
   * dropping a real academic record from the response.
   */
  function fallbackOffering(id: string): OfferingRow {
    return {
      id,
      objectId: new Types.ObjectId(id),
      courseId: null,
      sectionId: null,
      termId: null,
      programmeId: null,
      assessmentSchemeOverride: null,
      termRef: null,
      courseCode: "",
      courseTitle: "",
      sectionName: "",
      termName: "",
      credits: 0,
    };
  }

  // ————————————————————— Marks grid —————————————————————

  async function getMarksGrid(
    assessmentId: string,
    principal: AuthenticatedPrincipal,
  ): Promise<MarksGrid> {
    const definition = await loadDefinitionOrThrow(assessmentId);
    const offering = await loadOfferingContext(toId(definition.courseOfferingId));
    await assertInstructorScope(principal, offering.id);
    const resolved = await resolveSchemeFor(offering);

    const cached = await deps.cache.getOrLoad<MarksGrid>(
      { group: CACHE_GROUPS.assessments, domain: assessmentDomains.gridForAssessment(assessmentId) },
      {
        // Short TTL: every write invalidates this domain, so the value only covers a
        // burst of grid reads.
        ttlSeconds: GRID_TTL_SECONDS,
        load: () => buildGrid(definition, offering, resolved),
      },
    );
    return cached.value;
  }

  async function buildGrid(
    definition: DefinitionRow,
    offering: OfferingRow,
    resolved: ResolvedScheme,
  ): Promise<MarksGrid> {
    /**
     * The roster is assembled in ONE aggregation: active enrolments for the offering
     * (index on `enrolments.courseOfferingId`) joined to `student_profiles` on
     * `studentUserId → userId`. A per-student query would be two hundred round trips.
     */
    const roster = (await EnrolmentModel.aggregate([
      { $match: { courseOfferingId: objectId(definition.courseOfferingId), status: "active" } },
      {
        $lookup: {
          from: COLLECTIONS.studentProfiles,
          localField: "studentUserId",
          foreignField: "userId",
          as: "profile",
        },
      },
      { $unwind: { path: "$profile", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          enrolmentId: "$_id",
          studentUserId: 1,
          enrollmentNumber: { $ifNull: ["$profile.enrollmentNumber", ""] },
          fullName: { $ifNull: ["$profile.fullName", ""] },
          rollNumber: "$profile.rollNumber",
        },
      },
      { $sort: { enrollmentNumber: 1, studentUserId: 1 } },
    ])) as Array<{
      enrolmentId: unknown;
      studentUserId: unknown;
      enrollmentNumber?: string;
      fullName?: string;
      rollNumber?: string | null;
    }>;

    // Second batched query rather than a per-row lookup. The unique
    // `{ assessmentId, studentUserId }` index serves this exact match.
    const results = (await AssessmentResultModel.find({
      assessmentId: definition._id,
    }).lean()) as ResultRow[];
    const resultByStudent = new Map(results.map((result) => [toId(result.studentUserId), result]));

    const isPublished = definition.state === "published";
    const rows: MarksGridRow[] = roster.map((entry) => {
      const studentUserId = toId(entry.studentUserId);
      const result = resultByStudent.get(studentUserId) ?? null;
      return toMarksGridRow({
        studentUserId,
        enrolmentId: toId(entry.enrolmentId),
        enrollmentNumber: entry.enrollmentNumber ?? "",
        fullName: entry.fullName ?? "",
        rollNumber: entry.rollNumber ?? null,
        result,
        isPublished: isPublished && (result?.publishedAt ?? null) !== null,
      });
    });

    return toMarksGrid({
      assessment: toAssessmentDefinitionDto(definition, {
        offering: offeringContextOf(offering),
        scheme: resolved.scheme,
        resultsSummary: summariseResults(results),
      }),
      rows,
      summary: summariseResults(results),
      scheme: resolved.scheme,
      generatedAt: new Date().toISOString(),
    });
  }

  // ————————————————————— Save results —————————————————————

  interface AcceptedRow {
    readonly record: MarkEntry;
    readonly enrolment: EnrolmentRow;
  }

  interface OperationMeta {
    readonly studentUserId: string;
    readonly existing: ResultRow | null;
    readonly desiredStatus: ResultStatus;
    readonly desiredMarks: number | null;
    readonly expectedVersion: number | undefined;
    readonly operationIndex: number;
  }

  interface BulkFailure {
    readonly index: number;
    readonly code?: number;
    readonly errmsg?: string;
  }

  function bulkWriteFailures(error: unknown): BulkFailure[] {
    const candidate = error as {
      code?: number;
      writeErrors?: BulkFailure[];
      result?: { getWriteErrors?: () => BulkFailure[] };
    };
    if (Array.isArray(candidate?.writeErrors)) return candidate.writeErrors;
    const fromResult = candidate?.result?.getWriteErrors?.();
    if (Array.isArray(fromResult)) return fromResult;
    return [];
  }

  async function saveResults(
    assessmentId: string,
    input: SaveAssessmentResultsRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<SaveAssessmentResultsResponse> {
    const definition = await loadDefinitionOrThrow(assessmentId);
    if (definition.state === "archived") {
      throw invalidStateTransition("Marks cannot be entered for an archived assessment");
    }
    const offeringId = toId(definition.courseOfferingId);
    await assertInstructorScope(principal, offeringId);

    const isPublished = definition.state === "published";
    /**
     * Writing to a published assessment is a *correction*: the mark a student can
     * already see is about to change, so it requires the correction capability and
     * leaves a revision record. Draft entry has no such requirement.
     */
    if (isPublished) assertPermission(principal, "assessment:result:correct");

    if (
      input.expectedDefinitionVersion !== undefined &&
      input.expectedDefinitionVersion !== definition.resultsVersion
    ) {
      throw conflict(
        "This assessment changed since the grid was loaded. Reload it and re-enter the marks.",
        { currentVersion: definition.resultsVersion },
      );
    }

    const maxMarks = definition.maxMarks;
    const termId = objectId(definition.termId);
    const now = new Date();
    const reason = isPublished
      ? input.mode === "submit"
        ? "Marks submitted while the assessment was published"
        : "Marks updated while the assessment was published"
      : null;

    const rejected: Array<{ studentUserId: string; message: string; code: string }> = [];
    const accepted: AcceptedRow[] = [];
    const seen = new Set<string>();

    // ONE `$in` query verifies every submitted student is actively enrolled; a
    // per-row existence check would be two hundred queries on a full grid.
    const studentIds = [...new Set(input.records.map((record) => record.studentUserId))];
    const enrolments = (studentIds.length === 0
      ? []
      : await EnrolmentModel.find({
          courseOfferingId: definition.courseOfferingId,
          studentUserId: { $in: studentIds.map((id) => new Types.ObjectId(id)) },
          status: "active" as const,
        }).lean()) as unknown as EnrolmentRow[];
    const enrolmentByStudent = new Map(
      enrolments.map((enrolment) => [toId(enrolment.studentUserId), enrolment]),
    );

    for (const record of input.records) {
      if (seen.has(record.studentUserId)) {
        rejected.push({
          studentUserId: record.studentUserId,
          code: "DUPLICATE_ROW",
          message: "This student appears more than once in the submission",
        });
        continue;
      }
      seen.add(record.studentUserId);

      const enrolment = enrolmentByStudent.get(record.studentUserId);
      if (!enrolment) {
        rejected.push({
          studentUserId: record.studentUserId,
          code: "NOT_ENROLLED",
          message: "This student is not actively enrolled on the course offering",
        });
        continue;
      }

      /**
       * `validateMark` is the domain's single implementation of the mark rules. It
       * also rejects a mark supplied with a non-graded status — the failure mode
       * that would otherwise turn "not graded" into a silent zero.
       */
      const problem = validateMark(record.marks, maxMarks, record.status);
      if (problem !== null) {
        rejected.push({
          studentUserId: record.studentUserId,
          code: "INVALID_MARK",
          message: problem,
        });
        continue;
      }

      accepted.push({ record, enrolment });
    }

    // Existing rows in ONE query, keyed by the unique { assessmentId, studentUserId }
    // index. Used for the optimistic-concurrency pre-check and to decide whether a
    // row is genuinely unchanged.
    const acceptedIds = accepted.map((row) => row.record.studentUserId);
    const existingRows = (acceptedIds.length === 0
      ? []
      : await AssessmentResultModel.find({
          assessmentId: definition._id,
          studentUserId: { $in: acceptedIds.map((id) => new Types.ObjectId(id)) },
        }).lean()) as ResultRow[];
    const existingByStudent = new Map(
      existingRows.map((result) => [toId(result.studentUserId), result]),
    );

    const writable: AcceptedRow[] = [];
    for (const row of accepted) {
      const expected = row.record.expectedVersion;
      if (expected === undefined) {
        writable.push(row);
        continue;
      }
      const existing = existingByStudent.get(row.record.studentUserId) ?? null;
      const actual = existing ? (existing.version ?? 0) : 0;
      if (actual !== expected) {
        rejected.push({
          studentUserId: row.record.studentUserId,
          code: "CONFLICT",
          message: "This mark was changed by someone else. Reload the grid and try again.",
        });
        continue;
      }
      writable.push(row);
    }

    const operations: Array<Record<string, unknown>> = [];
    const metas: OperationMeta[] = [];
    let unchanged = 0;

    for (const row of writable) {
      const status = row.record.status;
      // The invariant: a mark exists only for `graded`. `not_graded`, `absent` and
      // `not_submitted` *never* carry a number.
      const marks = status === "graded" ? (row.record.marks ?? null) : null;
      const existing = existingByStudent.get(row.record.studentUserId) ?? null;

      const alreadyTheSame =
        existing !== null &&
        existing.status === status &&
        (existing.marks ?? null) === marks &&
        (existing.countsTowardsTotal ?? true) === true &&
        (!isPublished || (existing.publishedAt ?? null) !== null);
      if (alreadyTheSame) {
        unchanged += 1;
        continue;
      }

      const set: Record<string, unknown> = {
        status,
        marks,
        countsTowardsTotal: true,
        gradedAt: status === "graded" ? now : null,
        gradedByUserId: status === "graded" ? principal.userId : null,
        updatedBy: principal.userId,
      };
      // A draft grid must never stamp a publication instant.
      if (isPublished) set.publishedAt = now;

      const filter: Record<string, unknown> = {
        assessmentId: definition._id,
        studentUserId: row.record.studentUserId,
      };
      const expected = row.record.expectedVersion;
      if (expected !== undefined) filter.version = expected;
      // A versioned write may not insert: a client that supplies a version believes
      // the row exists. Version 0 is the exception — it asserts "not yet created",
      // which is exactly what an upsert expresses.
      const upsert = expected === undefined || expected === 0;

      operations.push({
        updateOne: {
          filter,
          update: {
            $set: set,
            $setOnInsert: {
              courseOfferingId: definition.courseOfferingId,
              enrolmentId: row.enrolment._id,
              termId,
              revisionCount: 0,
            },
            $inc: { version: 1 },
          },
          upsert,
        },
      });
      metas.push({
        studentUserId: row.record.studentUserId,
        existing,
        desiredStatus: status,
        desiredMarks: marks,
        expectedVersion: expected,
        operationIndex: operations.length - 1,
      });
    }

    const affectedStudentIds = metas.map((meta) => meta.studentUserId);

    const saved = await withTransaction(
      deps.mongo,
      async (rawSession) => {
        const session = rawSession ?? undefined;
        let savedCount = operations.length;
        let upsertedIds: Record<number, unknown> = {};

        if (operations.length > 0) {
          try {
            const result = await AssessmentResultModel.bulkWrite(
              operations as unknown as Parameters<typeof AssessmentResultModel.bulkWrite>[0],
              { ordered: false, session },
            );
            upsertedIds = (result.upsertedIds ?? {});
          } catch (error) {
            const failures = bulkWriteFailures(error);
            const failed = new Set(
              failures.map((failure) => failure.index).filter((index) => index >= 0),
            );
            // If the driver could not tell us which row failed, the failure is
            // infrastructure rather than data and must abort the transaction.
            if (failed.size === 0 || failed.size !== failures.length) throw error;
            /**
             * A failed row is rejected, not fatal: the transaction continues so the
             * rows that validated commit. `ordered: false` is what allows the other
             * operations in the batch to run after a duplicate key.
             */
            for (const index of failed) {
              const meta = metas[index];
              if (!meta) continue;
              rejected.push({
                studentUserId: meta.studentUserId,
                code: "CONFLICT",
                message: "This mark was changed by someone else. Reload the grid and try again.",
              });
            }
            savedCount = operations.length - failed.size;
          }
        }

        /**
         * Versioned (`expectedVersion > 0`) writes use `upsert: false`, so a
         * concurrent change makes them a silent no-match rather than an error. One
         * confirmation query detects that and turns it into a rejection — the
         * difference between "your change was applied" and a lost update.
         */
        const strictMetas = metas.filter(
          (meta) => meta.expectedVersion !== undefined && meta.expectedVersion > 0,
        );
        const strictMisses = new Set<string>();
        if (strictMetas.length > 0) {
          const refreshed = (await AssessmentResultModel.find(
            {
              assessmentId: definition._id,
              studentUserId: {
                $in: strictMetas.map((meta) => new Types.ObjectId(meta.studentUserId)),
              },
            },
            { studentUserId: 1, version: 1 },
          ).lean()) as Array<{ studentUserId: unknown; version?: number }>;
          const versionNow = new Map(
            refreshed.map((row) => [toId(row.studentUserId), row.version ?? 0]),
          );
          for (const meta of strictMetas) {
            if (versionNow.get(meta.studentUserId) === meta.expectedVersion) {
              strictMisses.add(meta.studentUserId);
              savedCount -= 1;
              rejected.push({
                studentUserId: meta.studentUserId,
                code: "CONFLICT",
                message: "This mark was changed by someone else. Reload the grid and try again.",
              });
            }
          }
        }

        /**
         * Append a revision for every changed row of a *published* assessment, so a
         * correction to a mark the student has already seen survives independently
         * of the audit log. The revision is written in the same transaction as the
         * mark, so the two can never disagree.
         */
        if (isPublished) {
          const revisionDocs: Array<Record<string, unknown>> = [];
          const revisedResultIds: unknown[] = [];
          for (const meta of metas) {
            if (strictMisses.has(meta.studentUserId)) continue;
            const resultId = meta.existing?._id ?? upsertedIds[meta.operationIndex] ?? null;
            if (resultId === null) continue;
            revisionDocs.push({
              resultId,
              assessmentId: definition._id,
              studentUserId: meta.studentUserId,
              courseOfferingId: definition.courseOfferingId,
              previousStatus: meta.existing ? meta.existing.status : null,
              previousMarks: meta.existing?.marks ?? null,
              newStatus: meta.desiredStatus,
              newMarks: meta.desiredMarks,
              reason,
              changedByUserId: principal.userId,
              wasPublished: true,
              at: now,
            });
            revisedResultIds.push(resultId);
          }
          if (revisionDocs.length > 0) {
            await AssessmentRevisionModel.insertMany(
              revisionDocs as unknown,
              { session },
            );
            await AssessmentResultModel.updateMany(
              { _id: { $in: revisedResultIds } },
              { $inc: { revisionCount: 1 }, $set: { lastCorrectionReason: reason } },
              { session },
            );
          }
        }

        // Regenerate the definition token so any grid loaded before this write is
        // rejected on its next save rather than overwriting with stale context.
        await AssessmentDefinitionModel.updateOne(
          { _id: definition._id },
          { $set: { resultsVersion: newResultsVersion(), updatedBy: principal.userId } },
          { session },
        );

        await deps.audit.record({
          action: "assessment.results_saved",
          resourceType: DEFINITION_RESOURCE,
          resourceId: assessmentId,
          resourceLabel: definition.title,
          actor: actorOf(principal),
          reason: reason ?? (input.mode === "submit" ? "Marks submitted" : "Marks saved as draft"),
          // A summary, never the grid itself.
          changes: [
            { field: "saved", before: null, after: savedCount },
            { field: "unchanged", before: null, after: unchanged },
            { field: "rejected", before: null, after: rejected.length },
            { field: "students", before: null, after: affectedStudentIds.slice(0, 50) },
          ],
          session,
        });

        return savedCount;
      },
      { logger, label: "assessments.saveResults" },
    );

    const invalidated: InvalidationPlan = {
      groups: [CACHE_GROUPS.dashboards, CACHE_GROUPS.reports],
      domains: [
        gridDomain(assessmentId),
        offeringListDomain(offeringId),
        ...studentVisibleDomains(affectedStudentIds),
      ],
    };
    // Invalidation happens only after the write has committed.
    await invalidate(invalidated);

    return {
      saved,
      unchanged,
      rejected,
      summary: await summaryForAssessment(definition._id),
      invalidatedCaches: invalidationCount(invalidated),
    };
  }

  // ————————————————————— Publish / unpublish —————————————————————

  async function publish(
    assessmentId: string,
    input: PublishAssessmentRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<PublishAssessmentResponse> {
    const definition = await loadDefinitionOrThrow(assessmentId);
    const offering = await loadOfferingContext(toId(definition.courseOfferingId));
    await assertInstructorScope(principal, offering.id);
    assertPermission(principal, "assessment:result:publish");

    if (definition.state === "published") {
      throw invalidStateTransition("This assessment is already published");
    }
    if (definition.state === "archived") {
      throw invalidStateTransition("An archived assessment cannot be published");
    }

    // ONE `$group` (index `{ assessmentId: 1, status: 1 }`) counts recorded and
    // ungraded rows; the roster size supplies the "no result row at all" count.
    const [tally] = await AssessmentResultModel.aggregate<TallyDocument>([
      { $match: { assessmentId: definition._id } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          notGraded: { $sum: { $cond: [{ $eq: ["$status", "not_graded"] }, 1, 0] } },
        },
      },
    ]);
    const recorded = tally?.total ?? 0;
    const ungraded = tally?.notGraded ?? 0;
    const rosterCount = await EnrolmentModel.countDocuments({
      courseOfferingId: definition.courseOfferingId,
      status: "active" as const,
    });
    const unrecorded = Math.max(0, rosterCount - recorded);
    const incompleteRows = ungraded + unrecorded;

    if (incompleteRows > 0 && !input.acknowledgeIncomplete) {
      // The details carry the count so the UI can ask "publish with N outstanding?"
      // instead of refusing with an unexplained error.
      throw academicRuleViolation(
        `${incompleteRows} ${incompleteRows === 1 ? "student has" : "students have"} no decision recorded yet. Publishing now will only show a provisional total.`,
        { incompleteRows },
      );
    }

    const studentsWithResults = (
      await AssessmentResultModel.find(
        { assessmentId: definition._id },
        { studentUserId: 1 },
      ).lean()
    ).map((row) => toId((row as { studentUserId: unknown }).studentUserId));

    const now = new Date();
    const publishedResults = await withTransaction(
      deps.mongo,
      async (rawSession) => {
        const session = rawSession ?? undefined;
        await AssessmentDefinitionModel.updateOne(
          { _id: definition._id, state: { $ne: "published" } },
          {
            $set: {
              state: "published",
              publishedAt: now,
              publishedByUserId: principal.userId,
              updatedBy: principal.userId,
            },
          },
          { session },
        );
        // Every row is stamped, including absent / not-submitted rows: the student
        // must see "absent" as a decision, not as missing data.
        await AssessmentResultModel.updateMany(
          { assessmentId: definition._id },
          { $set: { publishedAt: now, updatedBy: principal.userId } },
          { session },
        );
        await deps.audit.record({
          action: "assessment.published",
          resourceType: DEFINITION_RESOURCE,
          resourceId: assessmentId,
          resourceLabel: definition.title,
          actor: actorOf(principal),
          reason: input.note ?? null,
          changes: [
            { field: "state", before: definition.state, after: "published" },
            { field: "incompleteRows", before: null, after: incompleteRows },
          ],
          session,
        });
        return recorded;
      },
      { logger, label: "assessments.publish" },
    );

    await invalidate({
      groups: [CACHE_GROUPS.assessments, CACHE_GROUPS.dashboards, CACHE_GROUPS.reports],
      domains: [
        gridDomain(assessmentId),
        offeringListDomain(offering.id),
        ...studentVisibleDomains(studentsWithResults),
      ],
    });

    const updated = await loadDefinitionOrThrow(assessmentId);
    const resolved = await resolveSchemeFor(offering);

    /**
     * Notification fan-out is the support module's job, not this one. The published
     * audience is exposed through `publishedAssessmentSummary()` so the caller can
     * enqueue an `assessment_published` intent without re-deriving it here; hence
     * `notifiedStudents` is 0 from this service.
     */
    return {
      assessment: toAssessmentDefinitionDto(updated, {
        offering: offeringContextOf(offering),
        scheme: resolved.scheme,
        resultsSummary: await summaryForAssessment(updated._id),
      }),
      publishedResults,
      notifiedStudents: 0,
      incompleteRows,
    };
  }

  async function unpublish(
    assessmentId: string,
    input: UnpublishAssessmentRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<AssessmentDefinitionDto> {
    const definition = await loadDefinitionOrThrow(assessmentId);
    const offering = await loadOfferingContext(toId(definition.courseOfferingId));
    await assertInstructorScope(principal, offering.id);
    assertPermission(principal, "assessment:result:unpublish");
    // Withdrawing a publication is an administrator action: it changes what every
    // student can see, and it is the only way a published maximum may be redefined.
    if (!isAdmin(principal)) throw permissionDenied("assessment:result:unpublish");

    const reason = input.reason.trim();
    if (reason.length < 3) {
      throw validationError("A reason is required to withdraw a publication", [
        { path: "reason", code: "custom", message: "Give a reason for withdrawing the results" },
      ]);
    }
    if (definition.state !== "published") {
      throw invalidStateTransition("Only a published assessment can have its publication withdrawn");
    }

    const studentIds = (
      await AssessmentResultModel.find(
        { assessmentId: definition._id },
        { studentUserId: 1 },
      ).lean()
    ).map((row) => toId((row as { studentUserId: unknown }).studentUserId));

    await withTransaction(
      deps.mongo,
      async (rawSession) => {
        const session = rawSession ?? undefined;
        /**
         * The definition returns to draft; the *rows* keep their `publishedAt`, so
         * the correction history still shows that a mark was once visible.
         */
        await AssessmentDefinitionModel.updateOne(
          { _id: definition._id, state: "published" },
          {
            $set: {
              state: "draft",
              publishedAt: null,
              publishedByUserId: null,
              updatedBy: principal.userId,
            },
          },
          { session },
        );
        await deps.audit.record({
          action: "assessment.unpublished",
          resourceType: DEFINITION_RESOURCE,
          resourceId: assessmentId,
          resourceLabel: definition.title,
          actor: actorOf(principal),
          reason,
          changes: [{ field: "state", before: "published", after: "draft" }],
          session,
        });
      },
      { logger, label: "assessments.unpublish" },
    );

    await invalidate({
      groups: [CACHE_GROUPS.assessments, CACHE_GROUPS.dashboards, CACHE_GROUPS.reports],
      domains: [
        gridDomain(assessmentId),
        offeringListDomain(offering.id),
        ...studentVisibleDomains(studentIds),
      ],
    });

    const updated = await loadDefinitionOrThrow(assessmentId);
    const resolved = await resolveSchemeFor(offering);
    return toAssessmentDefinitionDto(updated, {
      offering: offeringContextOf(offering),
      scheme: resolved.scheme,
      resultsSummary: await summaryForAssessment(updated._id),
    });
  }

  // ————————————————————— Corrections and history —————————————————————

  async function correctResult(
    assessmentId: string,
    studentUserId: string,
    input: CorrectAssessmentResultRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<AssessmentResultDto> {
    const definition = await loadDefinitionOrThrow(assessmentId);
    await assertInstructorScope(principal, toId(definition.courseOfferingId));
    assertPermission(principal, "assessment:result:correct");

    const problem = validateMark(input.marks, definition.maxMarks, input.status);
    if (problem !== null) {
      throw validationError(problem, [{ path: "marks", code: "custom", message: problem }]);
    }
    const reason = input.reason.trim();
    if (reason.length === 0) {
      throw validationError("A reason is required to correct a mark", [
        { path: "reason", code: "custom", message: "Explain why the mark is being corrected" },
      ]);
    }

    const existing = (await AssessmentResultModel.findOne({
      assessmentId: definition._id,
      studentUserId,
    }).lean()) as ResultRow | null;
    if (!existing) throw notFound("Assessment result for this student", studentUserId);

    if (input.expectedVersion !== undefined && (existing.version ?? 0) !== input.expectedVersion) {
      throw conflict("This mark was changed by someone else. Reload it and try again.", {
        currentVersion: existing.version ?? 0,
      });
    }

    const marks = input.status === "graded" ? (input.marks ?? null) : null;
    const wasPublished =
      definition.state === "published" || (existing.publishedAt ?? null) !== null;
    const now = new Date();
    const previousStatus = existing.status;
    const previousMarks = existing.marks ?? null;

    const updated = await withTransaction(
      deps.mongo,
      async (rawSession) => {
        const session = rawSession ?? undefined;
        const filter: Record<string, unknown> = { _id: existing._id };
        if (input.expectedVersion !== undefined) filter.version = input.expectedVersion;
        const document = (await AssessmentResultModel.findOneAndUpdate(
          filter,
          {
            $set: {
              status: input.status,
              marks,
              gradedAt: input.status === "graded" ? now : (existing.gradedAt ?? null),
              gradedByUserId: input.status === "graded" ? principal.userId : null,
              lastCorrectionReason: reason,
              updatedBy: principal.userId,
            },
            $inc: { version: 1, revisionCount: 1 },
          },
          { new: true, session },
        ).lean()) as ResultRow | null;
        if (!document) {
          throw conflict("This mark was changed by someone else. Reload it and try again.");
        }

        /**
         * The revision is appended in the same transaction as the mark. A correction
         * that committed without its history record would be exactly the situation
         * the history exists to prevent.
         */
        // Named explicitly rather than inferred: the payload has a field called
        // `at`, which collides with `Array.prototype.at` when TypeScript infers the
        // type of an inline array literal, producing a spurious overload failure.
        const revision: AssessmentRevisionFields = {
          resultId: new Types.ObjectId(toId(existing._id)),
          assessmentId: new Types.ObjectId(toId(definition._id)),
          studentUserId: new Types.ObjectId(studentUserId),
          courseOfferingId: new Types.ObjectId(toId(definition.courseOfferingId)),
          previousStatus,
          previousMarks,
          newStatus: input.status,
          newMarks: marks,
          reason,
          changedByUserId: new Types.ObjectId(principal.userId),
          wasPublished,
          at: now,
        };
        await AssessmentRevisionModel.create([revision]);

        await deps.audit.record({
          action: "assessment.result_corrected",
          resourceType: RESULT_RESOURCE,
          resourceId: toId(existing._id),
          resourceLabel: definition.title,
          actor: actorOf(principal),
          reason,
          changes: [
            { field: "status", before: previousStatus, after: input.status },
            { field: "marks", before: previousMarks, after: marks },
          ],
          session,
        });

        return document;
      },
      { logger, label: "assessments.correctResult" },
    );

    await invalidate({
      groups: [CACHE_GROUPS.dashboards, CACHE_GROUPS.reports],
      domains: [
        gridDomain(assessmentId),
        offeringListDomain(toId(definition.courseOfferingId)),
        ...studentVisibleDomains([studentUserId]),
      ],
    });

    const profile = (await StudentProfileModel.findOne({ userId: studentUserId }).lean()) as
      | ProfileRow
      | null;
    return toAssessmentResultDto(updated, {
      student: {
        id: studentUserId,
        enrollmentNumber: profile?.enrollmentNumber ?? "",
        fullName: profile?.fullName ?? "",
      },
      outOf: definition.maxMarks,
      gradedBy: principal.userId,
    });
  }

  async function listRevisions(
    assessmentId: string,
    query: ListQuery,
    principal?: AuthenticatedPrincipal,
  ): Promise<Paginated<AssessmentRevisionDto>> {
    const definition = await loadDefinitionOrThrow(assessmentId);
    if (principal) await assertInstructorScope(principal, toId(definition.courseOfferingId));

    const skip = (query.page - 1) * query.pageSize;
    // Index `{ assessmentId: 1, at: -1 }` serves filter and sort together.
    const [total, revisions] = await Promise.all([
      AssessmentRevisionModel.countDocuments({ assessmentId: definition._id }),
      AssessmentRevisionModel.find({ assessmentId: definition._id })
        .sort({ at: -1, _id: -1 })
        .skip(skip)
        .limit(query.pageSize)
        .lean(),
    ]);

    /**
     * The model is typed, so the lean result already satisfies the serialiser's
     * `AssessmentRevisionLike` shape. No assertion is needed — and an assertion
     * here would reintroduce the loose `string` status that let an invalid value
     * reach a write.
     */
    const revisionRows = revisions;
    const studentIds = [...new Set(revisionRows.map((revision) => toId(revision.studentUserId)))];
    const profiles = (studentIds.length === 0
      ? []
      : await StudentProfileModel.find(
          { userId: { $in: studentIds.map((id) => new Types.ObjectId(id)) } },
          { userId: 1, fullName: 1 },
        ).lean()) as ProfileRow[];
    const profileByUser = new Map(profiles.map((profile) => [toId(profile.userId), profile]));

    const items = revisionRows.map((revision) => {
      const studentUserId = toId(revision.studentUserId);
      const profile = profileByUser.get(studentUserId);
      return toAssessmentRevisionDto(revision, {
        student: { id: studentUserId, fullName: profile?.fullName ?? "" },
      });
    });

    return { items, total };
  }

  // ————————————————————— Student-facing views —————————————————————

  /**
   * Every assessment id a student-view payload references, so the cache
   * `revalidate` callback can re-check publication for exactly those ids.
   */
  function referencedAssessmentIds(payload: StudentAssessmentsResponse): string[] {
    const ids = new Set<string>();
    for (const offering of payload.offerings) {
      for (const component of offering.components) {
        for (const assessment of component.assessments) ids.add(assessment.assessmentId);
      }
    }
    for (const result of payload.recentResults) ids.add(result.assessmentId);
    return [...ids];
  }

  function studentViewTtlSeconds(): number {
    return deps.env?.CACHE_DASHBOARD_STUDENT_TTL_SECONDS ?? STUDENT_VIEW_FALLBACK_TTL_SECONDS;
  }

  async function studentView(query: {
    readonly studentUserId: string;
    readonly termId?: string;
    readonly courseOfferingId?: string;
  }): Promise<StudentAssessmentsResponse> {
    const cacheResult = await deps.cache.getOrLoad<StudentAssessmentsResponse>(
      {
        group: CACHE_GROUPS.assessments,
        domain: assessmentDomains.studentView(query.studentUserId),
      },
      {
        ttlSeconds: studentViewTtlSeconds(),
        load: () => buildStudentView(query),
        /**
         * Re-validates a cached payload before it is served.
         *
         * The version counters close the common race, but a withdrawal between the
         * version read and the value read could otherwise serve a mark the student
         * may no longer see. This callback re-queries the *current* state of every
         * assessment referenced by the cached payload and forces a reload if any is
         * no longer published. That is what makes it impossible for a withdrawn
         * publication to leak out of a warm cache. The payload itself is only ever
         * built from published definitions, so caching cannot store draft data.
         */
        revalidate: async (cached) => {
          const ids = referencedAssessmentIds(cached);
          if (ids.length === 0) return true;
          const stillPublished = await AssessmentDefinitionModel.find(
            { _id: { $in: ids.map((id) => new Types.ObjectId(id)) }, state: "published" },
            { _id: 1 },
          ).lean();
          return stillPublished.length === ids.length;
        },
      },
    );

    return { ...cacheResult.value, cached: cacheResult.source === "cache" };
  }

  async function buildStudentView(query: {
    readonly studentUserId: string;
    readonly termId?: string;
    readonly courseOfferingId?: string;
  }): Promise<StudentAssessmentsResponse> {
    const generatedAt = new Date().toISOString();
    const profile = (await StudentProfileModel.findOne({
      userId: query.studentUserId,
    }).lean()) as ProfileRow | null;
    if (!profile) throw notFound("Student profile", query.studentUserId);

    const student = {
      id: query.studentUserId,
      enrollmentNumber: profile.enrollmentNumber ?? "",
      fullName: profile.fullName ?? "",
    };

    const enrolmentFilter: Record<string, unknown> = {
      studentUserId: new Types.ObjectId(query.studentUserId),
      status: "active",
    };
    if (query.termId) enrolmentFilter.termId = new Types.ObjectId(query.termId);
    if (query.courseOfferingId) {
      enrolmentFilter.courseOfferingId = new Types.ObjectId(query.courseOfferingId);
    }

    // Index on enrolments: `{ studentUserId: 1, courseOfferingId: 1 }`.
    const enrolments = (await EnrolmentModel.find(enrolmentFilter).lean()) as unknown as EnrolmentRow[];
    if (enrolments.length === 0) {
      return toStudentAssessmentsResponse({
        student,
        term: null,
        offerings: [],
        recentResults: [],
        generatedAt,
        cached: false,
      });
    }

    const offeringIds = [...new Set(enrolments.map((enrolment) => toId(enrolment.courseOfferingId)))];
    const offerings = await loadOfferingContexts(offeringIds);

    /**
     * Only *published* definitions are ever read on this path. The result rows may
     * carry their own `publishedAt` from an earlier publication, so filtering on the
     * row would be insufficient after a withdrawal — the definition's state is the
     * authority. Index: `{ courseOfferingId: 1, state: 1 }`.
     */
    const definitionFilter: Record<string, unknown> = {
      courseOfferingId: { $in: offeringIds.map((id) => new Types.ObjectId(id)) },
      state: "published",
    };
    if (query.termId) definitionFilter.termId = new Types.ObjectId(query.termId);
    const rawDefinitions = (await AssessmentDefinitionModel.find(definitionFilter)
      .sort({ type: 1, sequence: 1 })
      .lean()) as DefinitionRow[];
    // Defence in depth: even if the query were served from a stale replica or a
    // future refactor dropped the state predicate, draft definitions never pass.
    const definitions = rawDefinitions.filter((definition) => definition.state === "published");

    const definitionIds = definitions.map((definition) => definition._id);
    // Index: unique `{ assessmentId: 1, studentUserId: 1 }`.
    const results = (definitionIds.length === 0
      ? []
      : await AssessmentResultModel.find({
          assessmentId: { $in: definitionIds },
          studentUserId: new Types.ObjectId(query.studentUserId),
        }).lean()) as ResultRow[];
    const resultByAssessment = new Map(
      results.map((result) => [toId(result.assessmentId), result]),
    );

    const instructorsByOffering = await loadInstructors(offeringIds);

    const offeringViews: StudentOfferingAssessments[] = [];
    const recent: Array<{
      readonly result: ResultRow;
      readonly definition: DefinitionRow;
      readonly offering: OfferingRow;
      readonly publishedAt: string;
    }> = [];

    for (const offeringId of offeringIds) {
      const offering = offerings.get(offeringId) ?? fallbackOffering(offeringId);
      const resolved = await resolveSchemeFor(offering);
      const offeringDefinitions = definitions.filter(
        (definition) => toId(definition.courseOfferingId) === offeringId,
      );

      const inputs: AssessmentResultInput[] = offeringDefinitions.map((definition) => {
        const result = resultByAssessment.get(toId(definition._id));
        // A published assessment with no recorded row is genuinely "not graded yet":
        // an explicit `not_graded` candidate keeps the component honestly incomplete
        // rather than silently shrinking the denominator.
        if (!result) {
          return {
            assessmentId: toId(definition._id),
            componentKey: definition.componentKey ?? null,
            type: definition.type,
            title: definition.title,
            sequence: definition.sequence,
            maxMarks: definition.maxMarks,
            status: "not_graded",
            marks: null,
            isPublished: true,
            assessmentDate: toCalendarDate(definition.assessmentDate ?? null),
          };
        }
        return resultInput(definition, result, true);
      });

      /**
       * The authoritative aggregation. A student read path always passes
       * `includeUnpublished: false`; combined with the published-only definition
       * filter above this makes an unpublished mark structurally unreachable.
       */
      const outcome: AggregationOutcome = aggregateInternalTotal({
        scheme: resolved.scheme,
        results: inputs,
        includeUnpublished: false,
      });

      const components = outcome.components.map((component) => {
        const componentDefinitions = offeringDefinitions.filter(
          (definition) =>
            definition.componentKey === component.componentKey ||
            (definition.componentKey === null && definition.type === component.type),
        );
        const assessments: StudentAssessmentResultDto[] = componentDefinitions.map((definition) => {
          const result = resultByAssessment.get(toId(definition._id));
          const publishedAt =
            toIso(result?.publishedAt ?? null) ?? toIso(definition.publishedAt) ?? generatedAt;
          if (!result) {
            return toStudentAssessmentResult({
              assessmentId: toId(definition._id),
              componentKey: definition.componentKey ?? null,
              type: definition.type,
              title: definition.title,
              sequence: definition.sequence,
              maxMarks: definition.maxMarks,
              weightagePercent: definition.weightagePercent ?? null,
              assessmentDate: toCalendarDate(definition.assessmentDate ?? null),
              status: "not_graded",
              marks: null,
              publishedAt,
            });
          }
          return toStudentAssessmentResult(studentResultInput(definition, result, publishedAt));
        });
        return toStudentComponentView(component, assessments);
      });

      for (const definition of offeringDefinitions) {
        const result = resultByAssessment.get(toId(definition._id));
        if (!result) continue;
        recent.push({
          result,
          definition,
          offering,
          publishedAt: toIso(result.publishedAt) ?? toIso(definition.publishedAt) ?? generatedAt,
        });
      }

      offeringViews.push(
        toStudentOfferingAssessments({
          offering: {
            id: offering.id,
            courseCode: offering.courseCode,
            courseTitle: offering.courseTitle,
            credits: offering.credits,
            sectionName: offering.sectionName,
            termName: offering.termName,
            instructors: instructorsByOffering.get(offeringId) ?? [],
          },
          scheme: resolved.scheme,
          components,
          internalTotal: toInternalTotal(outcome.internalTotal),
          generatedAt,
        }),
      );
    }

    // Most recently published first, bounded to five. Only rows that actually exist
    // are "recent results"; a pending assessment is not a result.
    recent.sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : a.publishedAt > b.publishedAt ? -1 : 0));
    const recentResults = recent.slice(0, 5).map((entry) =>
      toRecentStudentAssessmentResult(
        studentResultInput(
          entry.definition,
          entry.result,
          toIso(entry.result.publishedAt) ?? toIso(entry.definition.publishedAt) ?? generatedAt,
        ),
        {
          offeringId: entry.offering.id,
          courseCode: entry.offering.courseCode,
          courseTitle: entry.offering.courseTitle,
        },
      ),
    );

    return toStudentAssessmentsResponse({
      student,
      term: resolveTermRef(offerings, query.termId),
      offerings: offeringViews,
      recentResults,
      generatedAt,
      cached: false,
    });
  }

  /**
   * The term label shown alongside the student view. It comes from the offerings
   * actually returned, so the label always describes the data in the payload.
   */
  function resolveTermRef(
    offerings: Map<string, OfferingRow>,
    requestedTermId?: string,
  ): NamedRefDto | null {
    for (const offering of offerings.values()) {
      if (requestedTermId !== undefined && offering.termId?.toHexString() !== requestedTermId) {
        continue;
      }
      if (offering.termRef) return offering.termRef;
    }
    return null;
  }

  function resultInput(
    definition: DefinitionRow,
    result: ResultRow,
    isPublished: boolean,
  ): AssessmentResultInput {
    return {
      assessmentId: toId(definition._id),
      componentKey: definition.componentKey ?? null,
      type: definition.type,
      title: definition.title,
      sequence: definition.sequence,
      maxMarks: definition.maxMarks,
      status: resultStatus(result.status),
      marks: result.marks ?? null,
      isPublished,
      assessmentDate: toCalendarDate(definition.assessmentDate ?? null),
    };
  }

  function studentResultInput(definition: DefinitionRow, result: ResultRow, publishedAt: string) {
    return {
      assessmentId: toId(definition._id),
      componentKey: definition.componentKey ?? null,
      type: definition.type,
      title: definition.title,
      sequence: definition.sequence,
      maxMarks: definition.maxMarks,
      weightagePercent: definition.weightagePercent ?? null,
      assessmentDate: toCalendarDate(definition.assessmentDate ?? null),
      status: resultStatus(result.status),
      marks: result.marks ?? null,
      publishedAt,
    };
  }

  function resultStatus(value: string): ResultStatus {
    return value === "graded" || value === "absent" || value === "not_submitted"
      ? value
      : "not_graded";
  }

  /** Instructor display names per offering, in one batched query. */
  async function loadInstructors(offeringIds: readonly string[]): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    if (offeringIds.length === 0) return result;
    const assignments = (await FacultyAssignmentModel.find({
      courseOfferingId: { $in: offeringIds.map((id) => new Types.ObjectId(id)) },
      isActive: true,
    })
      .populate({ path: "facultyUserId", select: "name" })
      .lean()) as Array<{ courseOfferingId?: unknown; facultyUserId?: unknown }>;
    for (const assignment of assignments) {
      const offeringId = toId(assignment.courseOfferingId);
      const name = refString(assignment.facultyUserId, "name") ?? "";
      if (name.length === 0) continue;
      const list = result.get(offeringId) ?? [];
      list.push(name);
      result.set(offeringId, list);
    }
    return result;
  }

  async function studentOfferingView(query: {
    readonly studentUserId: string;
    readonly courseOfferingId: string;
  }): Promise<StudentOfferingAssessments> {
    const view = await studentView({
      studentUserId: query.studentUserId,
      courseOfferingId: query.courseOfferingId,
    });
    const offering = view.offerings.find((entry) => entry.offering.id === query.courseOfferingId);
    if (!offering) throw notFound("Assessment for this course offering");
    return offering;
  }

  // ————————————————————— Reports and totals —————————————————————

  /**
   * Batched internal totals for a whole offering. Exported on the service so the
   * reports and dashboard modules reuse the exact aggregation a student sees rather
   * than re-deriving it — a report that disagrees with the student page is worse
   * than no report.
   */
  function computeInternalTotals(params: {
    readonly scheme: AssessmentScheme;
    readonly definitions: readonly DefinitionRow[];
    readonly results: readonly ResultRow[];
    readonly studentUserIds: readonly string[];
    readonly profiles: ReadonlyMap<string, ProfileRow>;
  }): InternalTotalRow[] {
    const byStudent = new Map<string, AssessmentResultInput[]>();
    const definitionById = new Map(
      params.definitions.map((definition) => [toId(definition._id), definition]),
    );
    for (const result of params.results) {
      const definition = definitionById.get(toId(result.assessmentId));
      if (!definition) continue;
      const studentUserId = toId(result.studentUserId);
      const list = byStudent.get(studentUserId) ?? [];
      list.push(resultInput(definition, result, definition.state === "published"));
      byStudent.set(studentUserId, list);
    }

    return params.studentUserIds
      .map((studentUserId) => {
        const profile = params.profiles.get(studentUserId);
        // includeUnpublished: false — the report describes what students see.
        const outcome = aggregateInternalTotal({
          scheme: params.scheme,
          results: byStudent.get(studentUserId) ?? [],
          includeUnpublished: false,
        });
        return {
          studentUserId,
          enrollmentNumber: profile?.enrollmentNumber ?? "",
          fullName: profile?.fullName ?? "",
          achieved: outcome.internalTotal.achieved,
          maximum: outcome.internalTotal.maximum,
          percentage: outcome.internalTotal.percentage,
          isComplete: outcome.internalTotal.isComplete,
        };
      })
      .sort((a, b) =>
        a.enrollmentNumber < b.enrollmentNumber
          ? -1
          : a.enrollmentNumber > b.enrollmentNumber
            ? 1
            : 0,
      );
  }

  async function internalTotalsFor(
    offeringId: string,
    studentUserIds: readonly string[],
  ): Promise<InternalTotalRow[]> {
    const offering = await loadOfferingContext(offeringId);
    const resolved = await resolveSchemeFor(offering);
    const ids = [...new Set(studentUserIds)];
    if (ids.length === 0) return [];

    const objectIds = ids.map((id) => new Types.ObjectId(id));
    // Three batched queries, no per-student work. Indexes: definitions
    // `{ courseOfferingId: 1, state: 1 }`, results `{ studentUserId: 1,
    // courseOfferingId: 1 }`, profiles by `userId`.
    const [definitions, results, profiles] = await Promise.all([
      AssessmentDefinitionModel.find({
        courseOfferingId: offering.objectId,
        state: { $ne: "archived" },
      }).lean(),
      AssessmentResultModel.find({
        courseOfferingId: offering.objectId,
        studentUserId: { $in: objectIds },
      }).lean(),
      StudentProfileModel.find(
        { userId: { $in: objectIds } },
        { userId: 1, enrollmentNumber: 1, fullName: 1 },
      ).lean(),
    ]);
    const profileByUser = new Map(
      (profiles as ProfileRow[]).map((profile) => [toId(profile.userId), profile]),
    );
    return computeInternalTotals({
      scheme: resolved.scheme,
      definitions,
      results,
      studentUserIds: ids,
      profiles: profileByUser,
    });
  }

  async function offeringReport(
    offeringId: string,
    principal: AuthenticatedPrincipal,
  ): Promise<CourseAssessmentReport> {
    const offering = await loadOfferingContext(offeringId);
    await assertInstructorScope(principal, offeringId);
    const resolved = await resolveSchemeFor(offering);

    const definitions = (await AssessmentDefinitionModel.find({
      courseOfferingId: offering.objectId,
      state: { $ne: "archived" },
    })
      .sort({ type: 1, sequence: 1 })
      .lean()) as DefinitionRow[];

    /**
     * Per-assessment completion statistics in ONE aggregation. Index
     * `{ courseOfferingId: 1, status: 1 }` covers the match; the group runs over one
     * offering's rows, bounded by roster × assessments.
     */
    const tallies = await AssessmentResultModel.aggregate<TallyDocument>([
      { $match: { courseOfferingId: offering.objectId } },
      statusTallyGroup(),
    ]);
    const summaryByAssessment = new Map(
      tallies.map((tally) => [toId(tally._id), summaryFromTally(tally)]),
    );

    /**
     * Students with at least one outstanding mark, in ONE aggregation. Index
     * `{ courseOfferingId: 1, status: 1 }`.
     */
    const missingAgg = await AssessmentResultModel.aggregate<{
      _id: unknown;
      assessmentIds: unknown[];
    }>([
      { $match: { courseOfferingId: offering.objectId, status: "not_graded" } },
      { $group: { _id: "$studentUserId", assessmentIds: { $addToSet: "$assessmentId" } } },
    ]);

    const enrolments = (await EnrolmentModel.find({
      courseOfferingId: offering.objectId,
      status: "active",
    }).lean()) as unknown as EnrolmentRow[];
    const enrolmentStudentIds = [
      ...new Set(enrolments.map((enrolment) => toId(enrolment.studentUserId))),
    ];
    const missingStudentIds = missingAgg.map((row) => toId(row._id));
    const allStudentIds = [...new Set([...enrolmentStudentIds, ...missingStudentIds])];

    // Two more batched queries: every result row for the offering, and every
    // referenced student profile.
    const [rawResults, rawProfiles] = await Promise.all([
      AssessmentResultModel.find({ courseOfferingId: offering.objectId }).lean(),
      allStudentIds.length === 0
        ? Promise.resolve([])
        : StudentProfileModel.find(
            { userId: { $in: allStudentIds.map((id) => new Types.ObjectId(id)) } },
            { userId: 1, enrollmentNumber: 1, fullName: 1 },
          ).lean(),
    ]);
    const results = rawResults as ResultRow[];
    const profileByUser = new Map(
      (rawProfiles as ProfileRow[]).map((profile) => [toId(profile.userId), profile]),
    );

    const internalTotals = computeInternalTotals({
      scheme: resolved.scheme,
      definitions,
      results,
      studentUserIds: enrolmentStudentIds,
      profiles: profileByUser,
    });

    const definitionById = new Map(
      definitions.map((definition) => [toId(definition._id), definition]),
    );

    const assessments = definitions.map((definition) => {
      const summary = summaryByAssessment.get(toId(definition._id)) ?? EMPTY_SUMMARY;
      return {
        id: toId(definition._id),
        type: definition.type,
        title: definition.title,
        sequence: definition.sequence,
        maxMarks: definition.maxMarks,
        state: definition.state,
        assessmentDate: toCalendarDate(definition.assessmentDate ?? null),
        graded: summary.graded,
        absent: summary.absent,
        notSubmitted: summary.notSubmitted,
        notGraded: summary.notGraded,
        completionPercentage: summary.completionPercentage,
        average: summary.average,
        highest: summary.highest,
        lowest: summary.lowest,
      };
    });

    const missingMarks = missingAgg
      .map((row) => {
        const studentUserId = toId(row._id);
        const profile = profileByUser.get(studentUserId);
        const outstanding = row.assessmentIds
          .map((assessmentId) => definitionById.get(toId(assessmentId)))
          .filter((definition): definition is DefinitionRow => definition !== undefined)
          .map((definition) => ({
            assessmentId: toId(definition._id),
            title: definition.title,
            type: definition.type,
          }));
        return {
          studentUserId,
          enrollmentNumber: profile?.enrollmentNumber ?? "",
          fullName: profile?.fullName ?? "",
          outstanding,
        };
      })
      .filter((row) => row.outstanding.length > 0)
      .sort((a, b) =>
        a.enrollmentNumber < b.enrollmentNumber
          ? -1
          : a.enrollmentNumber > b.enrollmentNumber
            ? 1
            : 0,
      );

    return {
      offering: {
        id: offering.id,
        courseCode: offering.courseCode,
        courseTitle: offering.courseTitle,
        sectionName: offering.sectionName,
        termName: offering.termName,
      },
      assessments,
      missingMarks,
      internalTotals,
      generatedAt: new Date().toISOString(),
    };
  }

  // ————————————————————— CSV export —————————————————————

  async function exportMarks(
    offeringId: string,
    principal: AuthenticatedPrincipal,
  ): Promise<{ fileName: string; csv: string }> {
    const offering = await loadOfferingContext(offeringId);
    await assertInstructorScope(principal, offeringId);

    const definitions = (await AssessmentDefinitionModel.find({
      courseOfferingId: offering.objectId,
      state: { $ne: "archived" },
    })
      .sort({ type: 1, sequence: 1 })
      .lean()) as DefinitionRow[];

    const enrolments = (await EnrolmentModel.find({
      courseOfferingId: offering.objectId,
      status: "active",
    }).lean()) as unknown as EnrolmentRow[];
    const studentIds = [...new Set(enrolments.map((enrolment) => toId(enrolment.studentUserId)))];
    if (studentIds.length === 0) {
      const emptyName = `marks-${(offering.courseCode || "offering").toLowerCase()}-${slug(offering.termName)}.csv`;
      return { fileName: emptyName, csv: csvCell("Enrollment Number") + "," + csvCell("Student Name") };
    }

    const objectIds = studentIds.map((id) => new Types.ObjectId(id));
    const [rawResults, rawProfiles] = await Promise.all([
      AssessmentResultModel.find({
        courseOfferingId: offering.objectId,
        studentUserId: { $in: objectIds },
      }).lean(),
      StudentProfileModel.find(
        { userId: { $in: objectIds } },
        { userId: 1, enrollmentNumber: 1, fullName: 1 },
      ).lean(),
    ]);
    const results = rawResults as ResultRow[];
    const profileByUser = new Map(
      (rawProfiles as ProfileRow[]).map((profile) => [toId(profile.userId), profile]),
    );

    const resolved = await resolveSchemeFor(offering);
    const totals = computeInternalTotals({
      scheme: resolved.scheme,
      definitions,
      results,
      studentUserIds: studentIds,
      profiles: profileByUser,
    });
    const totalByStudent = new Map(totals.map((row) => [row.studentUserId, row]));

    const resultByKey = new Map(
      results.map((result) => [
        `${toId(result.assessmentId)}::${toId(result.studentUserId)}`,
        result,
      ]),
    );

    const header = [
      "Enrollment Number",
      "Student Name",
      ...definitions.map((definition) => `${definition.title} (out of ${definition.maxMarks})`),
      `Internal Total (out of ${totals[0]?.maximum ?? 0})`,
    ];

    const lines: string[] = [header.map(csvCell).join(",")];
    for (const studentUserId of [...studentIds].sort((a, b) => {
      const left = profileByUser.get(a)?.enrollmentNumber ?? "";
      const right = profileByUser.get(b)?.enrollmentNumber ?? "";
      return left < right ? -1 : left > right ? 1 : 0;
    })) {
      const profile = profileByUser.get(studentUserId);
      const cells: Array<string | number> = [
        profile?.enrollmentNumber ?? "",
        profile?.fullName ?? "",
      ];
      for (const definition of definitions) {
        cells.push(cellForResult(resultByKey.get(`${toId(definition._id)}::${studentUserId}`)));
      }
      cells.push(totalByStudent.get(studentUserId)?.achieved ?? "");
      lines.push(cells.map(csvCell).join(","));
    }

    const fileName = `marks-${(offering.courseCode || "offering").toLowerCase()}-${slug(offering.termName)}.csv`;
    return { fileName, csv: lines.join("\r\n") };
  }

  /**
   * A blank cell means "not graded yet". `ABSENT` and `NOT SUBMITTED` are literal
   * words because those are decisions the institution made, and writing `0` would
   * silently change their meaning in a spreadsheet.
   */
  function cellForResult(result: ResultRow | undefined): string | number {
    if (!result) return "";
    switch (result.status) {
      case "graded":
        return result.marks ?? "";
      case "absent":
        return "ABSENT";
      case "not_submitted":
        return "NOT SUBMITTED";
      default:
        return "";
    }
  }

  /** RFC 4180 escaping: quote when the value contains a comma, quote or newline. */
  function csvCell(value: string | number | null | undefined): string {
    if (value === null || value === undefined) return "";
    const text = String(value);
    if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
    return text;
  }

  function slug(value: string): string {
    return value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);
  }

  // ————————————————————— Notification hand-off —————————————————————

  async function publishedAssessmentSummary(
    assessmentId: string,
  ): Promise<PublishedAssessmentSummary | null> {
    const definition = (await AssessmentDefinitionModel.findOne({
      _id: assessmentId,
    }).lean()) as DefinitionRow | null;
    if (!definition || definition.state !== "published") return null;
    const studentUserIds = (
      await AssessmentResultModel.find(
        { assessmentId: definition._id },
        { studentUserId: 1 },
      ).lean()
    ).map((row) => toId((row as { studentUserId: unknown }).studentUserId));

    return {
      assessmentId: toId(definition._id),
      offeringId: toId(definition.courseOfferingId),
      termId: toId(definition.termId),
      sectionId: toId(definition.sectionId),
      programmeId: toId(definition.programmeId),
      componentKey: definition.componentKey ?? null,
      type: definition.type,
      title: definition.title,
      sequence: definition.sequence,
      maxMarks: definition.maxMarks,
      publishedAt: toIso(definition.publishedAt),
      studentUserIds,
    };
  }

  return {
    resolveScheme,
    createAssessment,
    getAssessment,
    updateAssessment,
    archiveAssessment,
    listAssessments,
    getMarksGrid,
    saveResults,
    publish,
    unpublish,
    correctResult,
    listRevisions,
    studentView,
    studentOfferingView,
    offeringReport,
    internalTotalsFor,
    exportMarks,
    publishedAssessmentSummary,
  };
}
