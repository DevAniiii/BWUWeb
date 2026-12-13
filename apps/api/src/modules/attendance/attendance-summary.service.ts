import { Types } from "mongoose";

import {
  EMPTY_TALLY,
  addTallies,
  statusToTallyKey,
  summariseAttendance,
  type AttendanceOutcome,
  type AttendanceTally,
} from "@ams/domain";
import {
  computePercentage,
  type AttendanceHistoryEntry,
  type AttendancePolicy,
  type AttendanceStatus,
  type AttendanceSummary,
  type CourseAttendanceReport,
  type PolicyScope,
  type SortDirection,
  type SubjectAttendanceDetail,
  type SubjectAttendanceSummary,
} from "@ams/contracts";

import { CACHE_GROUPS, attendanceDomains } from "../../infra/cache/domains.js";
import { COLLECTIONS } from "../../infra/db/schema-conventions.js";
import { notFound } from "../../infra/errors/app-error.js";
import { toId } from "../../infra/serialisation.js";
import type { Deps } from "../module-deps.js";
import { toAttendanceHistoryEntry, type AttendanceOfferingLabels } from "./attendance.serialiser.js";

/**
 * Attendance aggregation.
 *
 * Everything a user sees as a number is produced here and every one of those
 * numbers comes from `@ams/domain`. This service does the I/O — three set-based
 * aggregations, never a query per student or per offering — and the domain does
 * the arithmetic. That split is what keeps the API, the worker and the web
 * client's optimistic previews in agreement.
 *
 * ## The two invariants this file enforces
 *
 *  1. **Draft rosters never reach a student.** The records aggregation joins to
 *     `attendance_sessions` with a `$lookup` pipeline that keeps only
 *     `submissionState: "submitted"` and `status: "held"` sessions, and the
 *     `$unwind` is an inner join, so a record whose session is a draft simply
 *     does not exist for the purposes of a published figure.
 *
 *  2. **Cancelled sessions are excluded from every denominator** but are still
 *     reported, because "the class was cancelled" is information a student needs.
 *     They are counted in a separate pass over `attendance_sessions`, since a
 *     cancelled session may have no records at all.
 *
 * The overall figure is `attended ÷ conducted` over the *summed* tallies. It is
 * deliberately never the mean of the per-subject percentages: averaging would let
 * a subject with one class carry the same weight as a subject with forty.
 *
 * ## Why this file talks to collections rather than models
 *
 * A summary is a read-only, set-based projection. Expressing it with
 * `connection.collection(...)` pipelines keeps the whole read path in one place,
 * makes the index each stage relies on explicit, and lets the service be tested
 * against stubbed aggregation results without a database. Writes still go through
 * the models, in `attendance.service.ts`.
 */

// ————————————————————————————— Inputs and outputs —————————————————————————————

export interface SummariseStudentInput {
  readonly studentUserId: string;
  readonly termId?: string | null;
  readonly courseOfferingId?: string | null;
}

export interface SummariseOfferingInput {
  readonly courseOfferingId: string;
  /** Restricts the rows to these students; omit for the whole active roster. */
  readonly studentUserIds?: readonly string[];
}

export interface CountStudentsBelowThresholdInput {
  readonly termId?: string | null;
  readonly programmeId?: string | null;
  readonly sectionId?: string | null;
  readonly courseOfferingId?: string | null;
}

export interface HistoryForStudentInput {
  readonly studentUserId: string;
  readonly courseOfferingId?: string | null;
  readonly termId?: string | null;
  readonly from?: string | null;
  readonly to?: string | null;
  readonly status?: AttendanceStatus | null;
  /** When false, cancelled classes are omitted rather than shown with `status: null`. */
  readonly includeCancelled?: boolean;
  readonly sortDir?: SortDirection;
  readonly page?: number;
  readonly pageSize?: number;
}

export interface SubjectDetailInput {
  readonly studentUserId: string;
  readonly offeringId: string;
  readonly recentLimit?: number;
}

export interface PaginatedResult<T> {
  readonly rows: T[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly cached: boolean;
}

/** One student's attendance within one offering, already reduced by the policy. */
export interface OfferingAttendanceStudentRow {
  readonly studentUserId: string;
  readonly enrollmentNumber: string;
  readonly fullName: string;
  readonly tally: AttendanceTally;
  readonly outcome: AttendanceOutcome;
}

/**
 * Everything the dashboard and report modules need for a set of offerings, from a
 * fixed number of queries regardless of how many offerings or students are asked
 * for. Exported because issuing a query per offering is exactly the mistake this
 * shape exists to prevent.
 */
export interface OfferingAttendanceBatch {
  readonly courseOfferingId: string;
  readonly offering: {
    readonly id: string;
    readonly courseCode: string;
    readonly courseTitle: string;
    readonly credits: number;
    readonly sectionName: string;
    readonly termName: string;
    readonly instructors: readonly string[];
  };
  readonly policy: AttendancePolicy;
  readonly policySource: PolicyScope;
  readonly sessions: { readonly held: number; readonly cancelled: number; readonly draft: number };
  readonly distribution: ReadonlyArray<{
    readonly status: AttendanceStatus;
    readonly count: number;
    readonly percentage: number;
  }>;
  readonly totals: AttendanceTally;
  readonly students: readonly OfferingAttendanceStudentRow[];
}

export interface AttendanceSummaryService {
  summariseStudent(input: SummariseStudentInput): Promise<AttendanceSummary>;
  summariseOffering(input: SummariseOfferingInput): Promise<CourseAttendanceReport>;
  summariseManyOfferings(
    offeringIds: readonly string[],
    studentUserIds?: readonly string[],
  ): Promise<OfferingAttendanceBatch[]>;
  countStudentsBelowThreshold(input: CountStudentsBelowThresholdInput): Promise<number>;
  /**
   * Institution-wide attendance for the administrator dashboard.
   *
   * Computed with the same `applyPolicy` arithmetic as a single student's figure:
   * attended ÷ conducted summed across every record in scope. It is deliberately not
   * the mean of the per-student percentages — a student with two classes would
   * otherwise carry the same weight as a class representative with forty.
   */
  institutionAttendance(input: { termId?: string | null }): Promise<{
    conducted: number;
    attended: number;
    percentage: number | null;
    studentsBelowThreshold: number;
    subjectsBelowThreshold: number;
  }>;
  historyForStudent(input: HistoryForStudentInput): Promise<PaginatedResult<AttendanceHistoryEntry>>;
  subjectDetail(input: SubjectDetailInput): Promise<SubjectAttendanceDetail>;
}

// ————————————————————————————— Driver access —————————————————————————————

/**
 * Minimal structural views of the driver collection methods used here. The
 * summary service never writes, so only `aggregate`, `findOne` and `distinct` are
 * needed; keeping the surface this small is also what allows the unit tests to
 * stub a whole database with three functions.
 */
interface AggregateCapable {
  aggregate<Row>(pipeline: Record<string, unknown>[]): { toArray(): Promise<Row[]> };
}
interface FindOneCapable {
  findOne<Row>(filter: Record<string, unknown>): Promise<Row | null>;
}
interface DistinctCapable {
  distinct<Value>(field: string, filter: Record<string, unknown>): Promise<Value[]>;
}

// ————————————————————————————— Row shapes —————————————————————————————

type Bucket = { status: string; count: number };

/** Grouped by (offering, student) with a per-status bucket list. */
type TallyRow = {
  _id: { offering: unknown; student: unknown };
  buckets: Bucket[];
};

/** Cancelled sessions grouped by offering. */
type CancelledRow = { _id: unknown; cancelled: number };

/** Sessions grouped by (offering, submissionState, status). */
type SessionCountRow = {
  _id: { offering: unknown; submissionState: string; status: string };
  count: number;
};

type OfferingMetaRow = {
  _id: unknown;
  programmeId?: unknown;
  attendancePolicyOverrideId?: unknown;
  credits?: number;
  courseCode?: string;
  courseTitle?: string;
  courseCredits?: number;
  sectionName?: string;
  termName?: string;
  instructors?: string[];
};

type RosterRow = {
  studentUserId: unknown;
  enrollmentNumber?: string;
  fullName?: string;
  photoUrl?: string | null;
  rollNumber?: string | null;
};

type ProfileRow = {
  userId?: unknown;
  enrollmentNumber?: string;
  fullName?: string;
};

type NamedRefRow = { _id: unknown; code?: string; name?: string };

type CountRow = { value: number };

// ————————————————————————————— Small helpers —————————————————————————————

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function strArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

/** ObjectId for a validated 24-character identifier, or null when unusable. */
function oid(value: string | null | undefined): Types.ObjectId | null {
  if (!value || !Types.ObjectId.isValid(value)) return null;
  return new Types.ObjectId(value);
}

function objectIds(values: readonly string[]): Types.ObjectId[] {
  return values.map((value) => oid(value)).filter((value): value is Types.ObjectId => value !== null);
}

/** Reduces a bucket list to the `AttendanceTally` shape `@ams/domain` consumes. */
function tallyFromBuckets(buckets: readonly Bucket[] | undefined): AttendanceTally {
  const counts = { ...EMPTY_TALLY } as {
    present: number;
    absent: number;
    late: number;
    excused: number;
    cancelled: number;
  };
  for (const bucket of buckets ?? []) {
    if (
      bucket.status === "present" ||
      bucket.status === "absent" ||
      bucket.status === "late" ||
      bucket.status === "excused"
    ) {
      counts[statusToTallyKey(bucket.status)] += num(bucket.count);
    }
  }
  return counts;
}

function zeroTally(): AttendanceTally {
  return { ...EMPTY_TALLY };
}

/** `YYYY-MM-DD` → the `Date` pinned to UTC midnight, the storage convention. */
function utcMidnight(calendarDate: string): Date {
  return new Date(`${calendarDate}T00:00:00.000Z`);
}

/**
 * The offering-label lookup stages, shared by every pipeline that needs to show a
 * course code next to an attendance row. `localField` is the field on the current
 * document that holds the offering id.
 */
function offeringLabelStages(localField: string): Record<string, unknown>[] {
  return [
    {
      $lookup: {
        from: COLLECTIONS.courseOfferings,
        localField,
        foreignField: "_id",
        as: "__offering",
      },
    },
    { $unwind: { path: "$__offering", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: COLLECTIONS.courses,
        localField: "__offering.courseId",
        foreignField: "_id",
        as: "__course",
      },
    },
    {
      $lookup: {
        from: COLLECTIONS.sections,
        localField: "__offering.sectionId",
        foreignField: "_id",
        as: "__section",
      },
    },
    {
      $lookup: {
        from: COLLECTIONS.academicTerms,
        localField: "__offering.termId",
        foreignField: "_id",
        as: "__term",
      },
    },
  ];
}

function offeringLabelProjection(): Record<string, unknown> {
  return {
    offeringCourseCode: { $arrayElemAt: ["$__course.code", 0] },
    offeringCourseTitle: { $arrayElemAt: ["$__course.title", 0] },
    offeringSectionName: { $arrayElemAt: ["$__section.name", 0] },
    offeringTermName: { $arrayElemAt: ["$__term.name", 0] },
  };
}

// ————————————————————————————— Driver helpers —————————————————————————————

function aggregateRows<Row>(
  deps: Deps,
  collection: string,
  pipeline: Record<string, unknown>[],
): Promise<Row[]> {
  const capable = deps.mongo.connection.collection(collection) as unknown as AggregateCapable;
  return capable.aggregate<Row>(pipeline).toArray();
}

function findOneRow<Row>(
  deps: Deps,
  collection: string,
  filter: Record<string, unknown>,
): Promise<Row | null> {
  const capable = deps.mongo.connection.collection(collection) as unknown as FindOneCapable;
  return capable.findOne<Row>(filter);
}

function distinctValues<Value>(
  deps: Deps,
  collection: string,
  field: string,
  filter: Record<string, unknown>,
): Promise<Value[]> {
  const capable = deps.mongo.connection.collection(collection) as unknown as DistinctCapable;
  return capable.distinct<Value>(field, filter);
}

/**
 * Offering metadata in one aggregation: course code/title/credits, section and
 * term names, and active instructor names. The lookups are primary-key lookups on
 * `courses`, `sections` and `academic_terms`; the instructor lookup uses the
 * `faculty_assignments` `{ courseOfferingId: 1, role: 1 }` index and joins `users`
 * by primary key. Shared with the session service so a session list and a summary
 * can never disagree about a course code.
 */
function offeringMetaPipeline(offeringIds: readonly string[]): Record<string, unknown>[] {
  return [
    { $match: { _id: { $in: objectIds(offeringIds) } } },
    { $lookup: { from: COLLECTIONS.courses, localField: "courseId", foreignField: "_id", as: "course" } },
    { $lookup: { from: COLLECTIONS.sections, localField: "sectionId", foreignField: "_id", as: "section" } },
    { $lookup: { from: COLLECTIONS.academicTerms, localField: "termId", foreignField: "_id", as: "term" } },
    {
      $lookup: {
        from: COLLECTIONS.facultyAssignments,
        let: { offeringId: "$_id" },
        pipeline: [
          { $match: { $expr: { $eq: ["$courseOfferingId", "$$offeringId"] }, isActive: true } },
          { $sort: { assignedAt: 1 } },
          {
            $lookup: {
              from: COLLECTIONS.users,
              localField: "facultyUserId",
              foreignField: "_id",
              as: "faculty",
            },
          },
          { $project: { _id: 0, name: { $arrayElemAt: ["$faculty.name", 0] } } },
        ],
        as: "activeFaculty",
      },
    },
    {
      $project: {
        programmeId: 1,
        attendancePolicyOverrideId: 1,
        credits: 1,
        courseCode: { $arrayElemAt: ["$course.code", 0] },
        courseTitle: { $arrayElemAt: ["$course.title", 0] },
        courseCredits: { $arrayElemAt: ["$course.credits", 0] },
        sectionName: { $arrayElemAt: ["$section.name", 0] },
        termName: { $arrayElemAt: ["$term.name", 0] },
        instructors: "$activeFaculty.name",
      },
    },
  ];
}

/**
 * Offering labels for the session DTOs, in one aggregation. Exported because the
 * session service (and any future module that renders an attendance row) needs the
 * same three names and must not grow its own copy of the pipeline.
 */
export async function loadOfferingLabels(
  deps: Deps,
  offeringIds: readonly string[],
): Promise<Map<string, AttendanceOfferingLabels>> {
  const ids = [...new Set(offeringIds.filter((value) => oid(value) !== null))];
  const result = new Map<string, AttendanceOfferingLabels>();
  if (ids.length === 0) return result;
  // Index: `course_offerings._id` primary key; the nested lookups are primary-key
  // or unique-index lookups (see `offeringMetaPipeline`).
  const rows = await aggregateRows<OfferingMetaRow>(
    deps,
    COLLECTIONS.courseOfferings,
    offeringMetaPipeline(ids),
  );
  for (const row of rows) {
    const id = toId(row._id);
    result.set(id, {
      id,
      courseCode: str(row.courseCode),
      courseTitle: str(row.courseTitle),
      sectionName: str(row.sectionName),
      termName: str(row.termName),
    });
  }
  return result;
}

// ————————————————————————————— Service —————————————————————————————

export function createAttendanceSummaryService(deps: Deps): AttendanceSummaryService {
  const summaryTtl = deps.env.CACHE_ATTENDANCE_SUMMARY_TTL_SECONDS;

  function aggregate<Row>(collection: string, pipeline: Record<string, unknown>[]): Promise<Row[]> {
    return aggregateRows<Row>(deps, collection, pipeline);
  }

  function findOne<Row>(collection: string, filter: Record<string, unknown>): Promise<Row | null> {
    return findOneRow<Row>(deps, collection, filter);
  }

  function distinct<Value>(collection: string, field: string, filter: Record<string, unknown>): Promise<Value[]> {
    return distinctValues<Value>(deps, collection, field, filter);
  }

  /**
   * The records aggregation.
   *
   * One pipeline produces every per-offering (and per-student) tally in scope.
   * The `$match` uses `attendance_records`:
   *   - `{ studentUserId: 1, termId: 1 }` for a student's term view,
   *   - `{ studentUserId: 1, courseOfferingId: 1, status: 1 }` for one offering,
   *   - `{ courseOfferingId: 1, studentUserId: 1 }` for a course report.
   * The `$lookup` reaches `attendance_sessions` by primary key (`_id`), so it is a
   * point lookup per record, and the pipeline inside it applies the submitted/held
   * filter **before** anything is joined back.
   */
  function tallyRows(scope: {
    studentUserId?: string | null;
    studentUserIds?: readonly string[];
    courseOfferingId?: string | null;
    offeringIds?: readonly string[];
    termId?: string | null;
  }): Promise<TallyRow[]> {
    const match: Record<string, unknown> = {};
    const student = oid(scope.studentUserId);
    if (student) match.studentUserId = student;
    else if (scope.studentUserIds && scope.studentUserIds.length > 0) {
      match.studentUserId = { $in: objectIds(scope.studentUserIds) };
    }
    const offering = oid(scope.courseOfferingId);
    if (offering) match.courseOfferingId = offering;
    else if (scope.offeringIds && scope.offeringIds.length > 0) {
      match.courseOfferingId = { $in: objectIds(scope.offeringIds) };
    }
    const term = oid(scope.termId);
    if (term) match.termId = term;

    return aggregate<TallyRow>(COLLECTIONS.attendanceRecords, [
      { $match: match },
      {
        $lookup: {
          from: COLLECTIONS.attendanceSessions,
          let: { sessionId: "$sessionId" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$_id", "$$sessionId"] },
                submissionState: "submitted",
                status: "held",
              },
            },
            { $project: { _id: 1 } },
          ],
          as: "session",
        },
      },
      // Inner unwind: a record whose session is a draft or cancelled is dropped
      // here and therefore contributes to no figure a student can see.
      { $unwind: "$session" },
      {
        $group: {
          _id: { offering: "$courseOfferingId", student: "$studentUserId", status: "$status" },
          count: { $sum: 1 },
        },
      },
      {
        $group: {
          _id: { offering: "$_id.offering", student: "$_id.student" },
          buckets: { $push: { status: "$_id.status", count: "$count" } },
        },
      },
    ]);
  }

  /**
   * Cancelled sessions grouped by offering. Index `{ status: 1, date: -1 }` on
   * `attendance_sessions` serves the status equality; `termId` narrows it further.
   * Cancellation is a session property, so this pass is independent of who was
   * marked and is what allows a fully cancelled class to be reported at all.
   */
  async function cancelledRows(scope: {
    courseOfferingId?: string | null;
    offeringIds?: readonly string[];
    termId?: string | null;
  }): Promise<Map<string, number>> {
    const match: Record<string, unknown> = { status: "cancelled" };
    const offering = oid(scope.courseOfferingId);
    if (offering) match.courseOfferingId = offering;
    else if (scope.offeringIds) {
      if (scope.offeringIds.length === 0) return new Map();
      match.courseOfferingId = { $in: objectIds(scope.offeringIds) };
    }
    const term = oid(scope.termId);
    if (term) match.termId = term;

    const rows = await aggregate<CancelledRow>(COLLECTIONS.attendanceSessions, [
      { $match: match },
      { $group: { _id: "$courseOfferingId", cancelled: { $sum: 1 } } },
    ]);
    return new Map(rows.map((row) => [toId(row._id), num(row.cancelled)]));
  }

  /** Session counts per offering: held (submitted), draft and cancelled. */
  async function sessionCountRows(offeringIds: readonly string[]): Promise<Map<string, { held: number; cancelled: number; draft: number }>> {
    if (offeringIds.length === 0) return new Map();
    const rows = await aggregate<SessionCountRow>(COLLECTIONS.attendanceSessions, [
      // Index `{ courseOfferingId: 1, date: -1 }` prefix serves the `$in`.
      { $match: { courseOfferingId: { $in: objectIds(offeringIds) } } },
      {
        $group: {
          _id: { offering: "$courseOfferingId", submissionState: "$submissionState", status: "$status" },
          count: { $sum: 1 },
        },
      },
    ]);
    const result = new Map<string, { held: number; cancelled: number; draft: number }>();
    for (const row of rows) {
      const id = toId(row._id.offering);
      const entry = result.get(id) ?? { held: 0, cancelled: 0, draft: 0 };
      if (row._id.status === "cancelled") entry.cancelled += num(row.count);
      else if (row._id.submissionState === "submitted") entry.held += num(row.count);
      else entry.draft += num(row.count);
      result.set(id, entry);
    }
    return result;
  }

  /**
   * Offering metadata in one aggregation: course code/title/credits, section and
   * term names, and active instructor names. The lookups are primary-key lookups
   * on `courses`, `sections` and `academic_terms`; the instructor lookup uses the
   * `faculty_assignments` `{ courseOfferingId: 1, role: 1 }` index and joins
   * `users` by primary key.
   */
  function offeringMetaRows(offeringIds: readonly string[]): Promise<OfferingMetaRow[]> {
    if (offeringIds.length === 0) return Promise.resolve([]);
    return aggregate<OfferingMetaRow>(COLLECTIONS.courseOfferings, offeringMetaPipeline(offeringIds));
  }

  /**
   * The active roster of one set of offerings, with identity, in ONE aggregation.
   * Index: `enrolments` unique `{ courseOfferingId: 1, studentUserId: 1 }` prefix;
   * the profile join is a primary-key/unique lookup on `student_profiles.userId`.
   */
  async function rosterRows(input: {
    offeringIds: readonly string[];
    studentUserIds?: readonly string[];
  }): Promise<Map<string, RosterRow[]>> {
    const result = new Map<string, RosterRow[]>();
    if (input.offeringIds.length === 0) return result;
    const match: Record<string, unknown> = {
      courseOfferingId: { $in: objectIds(input.offeringIds) },
      status: "active",
    };
    if (input.studentUserIds && input.studentUserIds.length > 0) {
      match.studentUserId = { $in: objectIds(input.studentUserIds) };
    }
    const rows = await aggregate<{
      courseOfferingId: unknown;
      studentUserId: unknown;
      enrollmentNumber?: string;
      fullName?: string;
      photoUrl?: string | null;
      rollNumber?: string | null;
    }>(COLLECTIONS.enrolments, [
      { $match: match },
      {
        $lookup: {
          from: COLLECTIONS.studentProfiles,
          localField: "studentUserId",
          foreignField: "userId",
          as: "profiles",
        },
      },
      {
        $project: {
          courseOfferingId: 1,
          studentUserId: 1,
          enrollmentNumber: { $arrayElemAt: ["$profiles.enrollmentNumber", 0] },
          fullName: { $arrayElemAt: ["$profiles.fullName", 0] },
          photoUrl: { $arrayElemAt: ["$profiles.photoUrl", 0] },
          rollNumber: { $arrayElemAt: ["$profiles.rollNumber", 0] },
        },
      },
      { $sort: { enrollmentNumber: 1 } },
    ]);

    // Rows are bucketed by offering here so the caller can slice the roster per
    // offering without another round trip.
    for (const row of rows) {
      const offeringId = toId(row.courseOfferingId);
      const list = result.get(offeringId) ?? [];
      list.push({
        studentUserId: row.studentUserId,
        enrollmentNumber: str(row.enrollmentNumber),
        fullName: str(row.fullName),
        photoUrl: row.photoUrl ?? null,
        rollNumber: row.rollNumber ?? null,
      });
      result.set(offeringId, list);
    }
    return result;
  }

  /** One student's identity, from the profile when it exists. */
  async function studentIdentity(studentUserId: string): Promise<{
    id: string;
    enrollmentNumber: string;
    fullName: string;
  }> {
    const id = oid(studentUserId);
    if (!id) return { id: studentUserId, enrollmentNumber: "", fullName: "" };
    // `student_profiles.userId` is unique, so this is one point read.
    const profile = await findOne<ProfileRow>(COLLECTIONS.studentProfiles, { userId: id });
    if (profile) {
      return {
        id: studentUserId,
        enrollmentNumber: str(profile.enrollmentNumber),
        fullName: str(profile.fullName),
      };
    }
    const user = await findOne<{ name?: string }>(COLLECTIONS.users, { _id: id });
    return { id: studentUserId, enrollmentNumber: "", fullName: str(user?.name) };
  }

  async function termRef(termId: string | null | undefined): Promise<{
    id: string;
    code: string;
    name: string;
  } | null> {
    const id = oid(termId);
    if (!id) return null;
    const row = await findOne<NamedRefRow>(COLLECTIONS.academicTerms, { _id: id });
    if (!row) return null;
    return { id: toId(row._id), code: str(row.code), name: str(row.name) };
  }

  /**
   * Resolves the attendance policy for a set of offerings, with the institution
   * default resolved exactly once.
   *
   * The settings service already walks offering → programme → institution, but
   * calling it once per offering would re-read the institution row repeatedly. So
   * the default is resolved once; a programme is queried only for offerings that
   * do not carry an offering-level override, and one query per distinct programme;
   * an offering is queried only when it has an explicit override. In the common
   * case — every offering inheriting the institution policy — the whole batch
   * costs a single query.
   */
  async function resolvePolicies(metas: readonly OfferingMetaRow[]): Promise<{
    policies: Map<string, { policy: AttendancePolicy; source: PolicyScope }>;
    institution: { policy: AttendancePolicy; source: PolicyScope; policyId: string | null };
  }> {
    const institution = await deps.settings.resolveAttendancePolicy({});
    const programmePolicies = new Map<
      string,
      { policy: AttendancePolicy; source: PolicyScope; policyId: string | null }
    >();

    for (const meta of metas) {
      if (meta.attendancePolicyOverrideId) continue;
      const programmeId = toId(meta.programmeId);
      if (!programmeId || programmePolicies.has(programmeId)) continue;
      const resolved = await deps.settings.resolveAttendancePolicy({ programmeId });
      programmePolicies.set(programmeId, resolved);
    }

    const result = new Map<string, { policy: AttendancePolicy; source: PolicyScope }>();
    for (const meta of metas) {
      const offeringId = toId(meta._id);
      let policy = institution.policy;
      let source = institution.source;
      if (meta.attendancePolicyOverrideId) {
        const resolved = await deps.settings.resolveAttendancePolicy({
          courseOfferingId: offeringId,
          programmeId: toId(meta.programmeId) || null,
        });
        policy = resolved.policy;
        source = resolved.source;
      } else {
        const programmeId = toId(meta.programmeId);
        const programme = programmeId ? programmePolicies.get(programmeId) : undefined;
        // A programme resolution whose `policyId` is the institution row means no
        // programme-level override exists, so the already-resolved default stands.
        if (programme && programme.policyId !== institution.policyId) {
          policy = programme.policy;
          source = programme.source;
        }
      }
      result.set(offeringId, { policy, source });
    }
    return { policies: result, institution };
  }

  /** Builds the contract's per-subject summary from a tally and the domain outcome. */
  function buildSubject(
    meta: OfferingMetaRow,
    tally: AttendanceTally,
    policy: AttendancePolicy,
  ): SubjectAttendanceSummary {
    const outcome = summariseAttendance(tally, policy);
    return {
      offering: {
        id: toId(meta._id),
        courseCode: str(meta.courseCode),
        courseTitle: str(meta.courseTitle),
        credits: num(meta.credits ?? meta.courseCredits),
        sectionName: str(meta.sectionName),
        termName: str(meta.termName),
        instructors: strArray(meta.instructors),
      },
      counts: {
        conducted: outcome.conducted,
        present: num(tally.present),
        absent: num(tally.absent),
        late: num(tally.late),
        excused: num(tally.excused),
        cancelled: num(tally.cancelled),
        missed: outcome.missed,
        attended: outcome.attended,
      },
      percentage: outcome.percentage,
      requiredPercentage: outcome.requiredPercentage,
      standing: outcome.standing,
      recovery: outcome.recovery,
    };
  }

  function distributionOf(tally: AttendanceTally): Array<{
    status: AttendanceStatus;
    count: number;
    percentage: number;
  }> {
    const total = num(tally.present) + num(tally.absent) + num(tally.late) + num(tally.excused);
    return (["present", "absent", "late", "excused"] as const).map((status) => {
      const value = num(tally[status]);
      return { status, count: value, percentage: computePercentage(value, total, 1) ?? 0 };
    });
  }

  // ————————————————————————————— summariseStudent —————————————————————————————

  /**
   * The loader behind the cache. Kept separate so the cache wrapper stays a thin
   * two-line function and the loader is easy to reason about.
   */
  async function loadStudentSummary(input: SummariseStudentInput): Promise<AttendanceSummary> {
    const id = oid(input.studentUserId);
    const enrolledOfferingIds = id
      ? (
          await distinct<unknown>(COLLECTIONS.enrolments, "courseOfferingId", {
            studentUserId: id,
            status: "active",
            ...(oid(input.termId) ? { termId: oid(input.termId) } : {}),
            ...(oid(input.courseOfferingId) ? { courseOfferingId: oid(input.courseOfferingId) } : {}),
          })
        ).map((value) => toId(value))
      : [];

    const [rows, identity, term] = await Promise.all([
      tallyRows({
        studentUserId: input.studentUserId,
        courseOfferingId: input.courseOfferingId,
        termId: input.termId,
      }),
      studentIdentity(input.studentUserId),
      termRef(input.termId),
    ]);

    const tallyByOffering = new Map<string, AttendanceTally>();
    for (const row of rows) {
      tallyByOffering.set(toId(row._id.offering), tallyFromBuckets(row.buckets));
    }

    // The offering set is the student's enrolments plus anything they have a
    // record for, so a subject with no conducted class still appears (as
    // `no_data`) instead of silently vanishing from the student's screen.
    const offeringIds = [...new Set([...enrolledOfferingIds, ...tallyByOffering.keys()])].filter(
      (value) => value.length > 0,
    );

    const [cancelled, metas] = await Promise.all([
      cancelledRows({ courseOfferingId: input.courseOfferingId, offeringIds, termId: input.termId }),
      offeringMetaRows(offeringIds),
    ]);
    const { policies, institution } = await resolvePolicies(metas);

    const subjects: SubjectAttendanceSummary[] = [];
    const tallies: AttendanceTally[] = [];
    for (const meta of metas) {
      const offeringId = toId(meta._id);
      const policy = policies.get(offeringId)?.policy;
      if (!policy) continue;
      const base = tallyByOffering.get(offeringId) ?? zeroTally();
      const tally: AttendanceTally = { ...base, cancelled: cancelled.get(offeringId) ?? 0 };
      tallies.push(tally);
      subjects.push(buildSubject(meta, tally, policy));
    }

    subjects.sort((a, b) => a.offering.courseCode.localeCompare(b.offering.courseCode));

    const shortfallSubjects = subjects
      .filter((subject) => subject.standing === "short")
      .sort(
        (a, b) =>
          (a.percentage ?? 0) - (b.percentage ?? 0) ||
          a.offering.courseCode.localeCompare(b.offering.courseCode),
      );

    // The overall figure comes from the summed tallies, never from averaging the
    // subject percentages. The institution policy is used for the overall because
    // the overall figure spans offerings whose policies may differ; each subject
    // still reports its own.
    const overallTally = addTallies(...tallies);
    const overall =
      subjects.length === 0 || tallies.length === 0
        ? null
        : (() => {
            const outcome = summariseAttendance(overallTally, institution.policy);
            return {
              conducted: outcome.conducted,
              present: num(overallTally.present),
              absent: num(overallTally.absent),
              late: num(overallTally.late),
              excused: num(overallTally.excused),
              cancelled: num(overallTally.cancelled),
              missed: outcome.missed,
              attended: outcome.attended,
              percentage: outcome.percentage,
              requiredPercentage: outcome.requiredPercentage,
              standing: outcome.standing,
              recovery: outcome.recovery,
            };
          })();

    return {
      student: identity,
      term,
      overall,
      subjects,
      shortfallSubjects,
      policy: institution.policy,
      generatedAt: new Date().toISOString(),
      cached: false,
    };
  }

  // ————————————————————————————— summariseManyOfferings —————————————————————————————

  async function loadOfferings(
    offeringIds: readonly string[],
    studentUserIds: readonly string[],
  ): Promise<OfferingAttendanceBatch[]> {
    const requested = [...new Set(offeringIds.filter((value) => oid(value) !== null))];
    if (requested.length === 0) return [];

    const [metas, roster, rows, cancelled, sessionCounts] = await Promise.all([
      offeringMetaRows(requested),
      rosterRows({ offeringIds: requested, studentUserIds }),
      tallyRows({ offeringIds: requested, studentUserIds }),
      cancelledRows({ offeringIds: requested }),
      sessionCountRows(requested),
    ]);
    const { policies } = await resolvePolicies(metas);

    const tallyByKey = new Map<string, AttendanceTally>();
    for (const row of rows) {
      tallyByKey.set(`${toId(row._id.offering)}::${toId(row._id.student)}`, tallyFromBuckets(row.buckets));
    }

    const studentsByOffering = new Map<string, OfferingAttendanceStudentRow[]>();
    const pushStudent = (offeringId: string, student: OfferingAttendanceStudentRow) => {
      const list = studentsByOffering.get(offeringId) ?? [];
      list.push(student);
      studentsByOffering.set(offeringId, list);
    };

    for (const meta of metas) {
      const offeringId = toId(meta._id);
      const policy = policies.get(offeringId)?.policy;
      if (!policy) continue;
      const rosterEntries = roster.get(offeringId) ?? [];
      const seen = new Set<string>();
      for (const entry of rosterEntries) {
        const studentUserId = toId(entry.studentUserId);
        seen.add(studentUserId);
        const tally = tallyByKey.get(`${offeringId}::${studentUserId}`) ?? zeroTally();
        pushStudent(offeringId, {
          studentUserId,
          enrollmentNumber: str(entry.enrollmentNumber),
          fullName: str(entry.fullName),
          tally,
          outcome: summariseAttendance(tally, policy),
        });
      }
      // A requested student who is no longer on the roster (dropped after being
      // marked) still needs an answer, so they are reported with their records.
      if (studentUserIds.length > 0) {
        for (const studentUserId of studentUserIds) {
          if (seen.has(studentUserId)) continue;
          const tally = tallyByKey.get(`${offeringId}::${studentUserId}`) ?? zeroTally();
          pushStudent(offeringId, {
            studentUserId,
            enrollmentNumber: "",
            fullName: "",
            tally,
            outcome: summariseAttendance(tally, policy),
          });
        }
      }
    }

    const batches: OfferingAttendanceBatch[] = [];
    for (const meta of metas) {
      const offeringId = toId(meta._id);
      const policyEntry = policies.get(offeringId);
      if (!policyEntry) continue;
      const students = (studentsByOffering.get(offeringId) ?? []).sort((a, b) =>
        a.enrollmentNumber.localeCompare(b.enrollmentNumber),
      );
      const totals = addTallies(...students.map((row) => row.tally));
      batches.push({
        courseOfferingId: offeringId,
        offering: {
          id: offeringId,
          courseCode: str(meta.courseCode),
          courseTitle: str(meta.courseTitle),
          credits: num(meta.credits ?? meta.courseCredits),
          sectionName: str(meta.sectionName),
          termName: str(meta.termName),
          instructors: strArray(meta.instructors),
        },
        policy: policyEntry.policy,
        policySource: policyEntry.source,
        sessions: sessionCounts.get(offeringId) ?? { held: 0, cancelled: 0, draft: 0 },
        distribution: distributionOf(totals),
        totals,
        students,
      });
    }
    return batches;
  }

  // ————————————————————————————— historyForStudent —————————————————————————————

  async function loadHistory(
    input: HistoryForStudentInput,
  ): Promise<{ rows: AttendanceHistoryEntry[]; total: number; page: number; pageSize: number }> {
    const page = Math.max(1, input.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, input.pageSize ?? 25));
    const includeCancelled = input.includeCancelled ?? true;

    const sessionFilter: Record<string, unknown> = includeCancelled
      ? { $or: [{ submissionState: "submitted" }, { status: "cancelled" }] }
      : { submissionState: "submitted", status: "held" };

    /**
     * Restrict to the student's own enrolments.
     *
     * Without this the query returns *every* session in the institution, because a
     * session belongs to an offering, not to a student — nothing in the session document
     * says who may read it. The scope has to be introduced here, from the enrolments
     * collection, and intersected with any explicit offering filter so a crafted
     * `courseOfferingId` cannot widen it either.
     *
     * Index: `enrolments { studentUserId: 1, status: 1, termId: 1 }`.
     */
    const enrolledOfferingIds = await distinct<unknown>(COLLECTIONS.enrolments, "courseOfferingId", {
      studentUserId: oid(input.studentUserId),
      status: "active",
      ...(input.termId ? { termId: oid(input.termId) } : {}),
    });
    const scopeIds = enrolledOfferingIds
      .map((value) => oid(toId(value)))
      .filter((value): value is Types.ObjectId => value !== null);

    const offering = oid(input.courseOfferingId);
    if (offering) {
      // An explicit offering is honoured only if the student is enrolled on it.
      sessionFilter.courseOfferingId = scopeIds.some((id) => id.equals(offering)) ? offering : { $in: [] };
    } else {
      sessionFilter.courseOfferingId = { $in: scopeIds };
    }
    const term = oid(input.termId);
    if (term) sessionFilter.termId = term;
    if (input.from || input.to) {
      sessionFilter.date = {
        ...(input.from ? { $gte: utcMidnight(input.from) } : {}),
        ...(input.to ? { $lte: utcMidnight(input.to) } : {}),
      };
    }
    if (input.status) {
      // Index `{ studentUserId: 1, courseOfferingId: 1, status: 1 }` serves this.
      const sessionIds = await distinct<unknown>(COLLECTIONS.attendanceRecords, "sessionId", {
        studentUserId: oid(input.studentUserId),
        status: input.status,
      });
      sessionFilter._id = { $in: sessionIds.map((value) => oid(toId(value))).filter((value) => value !== null) };
    }

    const sortDir = input.sortDir === "asc" ? 1 : -1;
    // Index `{ courseOfferingId: 1, date: -1 }` (or `{ date: -1 }`) serves the
    // sort; `$facet` keeps the page and the total in one round trip.
    const [facets] = await aggregate<{
      rows: Array<{
        _id: unknown;
        date: Date | string | null;
        slot: string;
        startTime?: string | null;
        status: string;
        topic?: string | null;
        courseOfferingId: unknown;
        offeringCourseCode?: string;
        offeringCourseTitle?: string;
      }>;
      total: CountRow[];
    }>(COLLECTIONS.attendanceSessions, [
      { $match: sessionFilter },
      { $sort: { date: sortDir, slot: sortDir, _id: sortDir } },
      {
        $facet: {
          rows: [
            { $skip: (page - 1) * pageSize },
            { $limit: pageSize },
            ...offeringLabelStages("courseOfferingId"),
            { $project: { date: 1, slot: 1, startTime: 1, status: 1, topic: 1, courseOfferingId: 1, ...offeringLabelProjection() } },
          ],
          total: [{ $count: "value" }],
        },
      },
    ]);

    const rows = facets?.rows ?? [];
    const total = num(facets?.total?.[0]?.value);
    const sessionIds = rows.map((row) => toId(row._id));
    const recordBySession = new Map<
      string,
      {
        _id: unknown;
        status: string;
        markedAt: Date | null;
        correctedAt?: Date | null;
        correctionReason?: string | null;
      }
    >();
    if (sessionIds.length > 0) {
      // Index `{ sessionId: 1, studentUserId: 1 }` — one query for the whole page.
      const records = await aggregate<{
        _id: unknown;
        sessionId: unknown;
        status: string;
        markedAt: Date;
        correctedAt?: Date | null;
        correctionReason?: string | null;
      }>(COLLECTIONS.attendanceRecords, [
        {
          $match: {
            sessionId: { $in: sessionIds.map((value) => oid(value)).filter((value) => value !== null) },
            studentUserId: oid(input.studentUserId),
          },
        },
        { $project: { sessionId: 1, status: 1, markedAt: 1, correctedAt: 1, correctionReason: 1 } },
      ]);
      for (const record of records) {
        recordBySession.set(toId(record.sessionId), record);
      }
    }

    return {
      total,
      page,
      pageSize,
      // Mapping is delegated to the serialiser so the wire shape is declared in
      // exactly one place (and a cancelled session, which has no mark, always
      // reports `status: null` rather than being rendered as an absence).
      rows: rows.map((row) =>
        toAttendanceHistoryEntry({
          sessionId: row._id,
          date: row.date,
          slot: str(row.slot),
          startTime: typeof row.startTime === "string" ? row.startTime : null,
          sessionStatus: row.status === "cancelled" ? "cancelled" : "held",
          topic: typeof row.topic === "string" ? row.topic : null,
          offering: {
            id: toId(row.courseOfferingId),
            courseCode: str(row.offeringCourseCode),
            courseTitle: str(row.offeringCourseTitle),
          },
          record: recordBySession.get(toId(row._id)) ?? null,
        }),
      ),
    };
  }

  // ————————————————————————————— Public API —————————————————————————————

  /**
   * Cached student summary. Kept as a local function (rather than only an object
   * method) so `subjectDetail` can call it without relying on `this`, which would
   * break the moment a caller destructured the service.
   */
  async function summariseStudent(input: SummariseStudentInput): Promise<AttendanceSummary> {
    const key = {
      group: CACHE_GROUPS.attendance,
      domain: attendanceDomains.summaryForStudent(input.studentUserId),
      parts: [input.termId ?? "all"],
    } as const;
    const result = await deps.cache.getOrLoad(key, {
      ttlSeconds: summaryTtl,
      load: () => loadStudentSummary(input),
    });
    return { ...result.value, cached: result.source === "cache" };
  }

  /**
   * Counts students below the requirement in **at least one** offering.
   *
   * Comparing a single institution-wide percentage would misreport a student who is
   * comfortably above the requirement overall but ineligible in one subject — which is
   * precisely the case a shortage report exists to surface. A student is counted once,
   * however many subjects put them below.
   */
  async function countStudentsBelowThreshold(
    input: CountStudentsBelowThresholdInput,
  ): Promise<number> {
    const offeringFilter: Record<string, unknown> = { status: { $ne: "archived" } };
    const term = oid(input.termId ?? null);
    if (term) offeringFilter["termId"] = term;
    const programme = oid(input.programmeId ?? null);
    if (programme) offeringFilter["programmeId"] = programme;
    const section = oid(input.sectionId ?? null);
    if (section) offeringFilter["sectionId"] = section;
    const explicitOffering = oid(input.courseOfferingId ?? null);
    if (explicitOffering) offeringFilter["_id"] = explicitOffering;

    const offeringIds = explicitOffering
      ? [String(input.courseOfferingId)]
      : (
          await aggregate<{ _id: unknown }>(COLLECTIONS.courseOfferings, [
            { $match: offeringFilter },
            { $project: { _id: 1 } },
          ])
        ).map((row) => toId(row._id));

    if (offeringIds.length === 0) return 0;

    const [rows, metas] = await Promise.all([
      tallyRows({ offeringIds }),
      offeringMetaRows(offeringIds),
    ]);
    // Each offering is judged against the policy that actually applies to it, so a
    // programme with a stricter requirement is not flattened into the institution
    // default.
    const { policies } = await resolvePolicies(metas);

    const perStudent = new Map<string, Map<string, AttendanceTally>>();
    for (const row of rows) {
      const studentId = toId(row._id.student);
      const offeringId = toId(row._id.offering);
      const byOffering = perStudent.get(studentId) ?? new Map<string, AttendanceTally>();
      byOffering.set(offeringId, tallyFromBuckets(row.buckets));
      perStudent.set(studentId, byOffering);
    }

    let below = 0;
    for (const byOffering of perStudent.values()) {
      for (const [offeringId, tally] of byOffering) {
        const policy = policies.get(offeringId)?.policy;
        if (!policy) continue;
        if (summariseAttendance(tally, policy).standing === "short") {
          below += 1;
          // Counted once: a student short in three subjects is one student to follow
          // up, not three.
          break;
        }
      }
    }
    return below;
  }

  /**
   * Institution-wide attendance for the administrator dashboard.
   *
   * Computed with the same arithmetic as a single student's figure — attended ÷
   * conducted summed across every submitted, held record in scope, then reduced by the
   * institution policy. It is deliberately not the mean of the per-student
   * percentages: a student with two classes would otherwise carry the same weight as
   * one with forty.
   */
  async function institutionAttendance(input: { termId?: string | null }): Promise<{
    conducted: number;
    attended: number;
    percentage: number | null;
    studentsBelowThreshold: number;
    subjectsBelowThreshold: number;
  }> {
    const sessionMatch: Record<string, unknown> = { status: "held", submissionState: "submitted" };
    const term = oid(input.termId ?? null);
    if (term) sessionMatch["termId"] = term;

    const sessionLookup = {
      $lookup: {
        from: COLLECTIONS.attendanceSessions,
        localField: "sessionId",
        foreignField: "_id",
        as: "session",
        pipeline: [{ $match: sessionMatch }, { $project: { _id: 1 } }],
      },
    };

    const [statusRows, subjectRows, belowThreshold] = await Promise.all([
      aggregate<{ _id: string; count: number }>(COLLECTIONS.attendanceRecords, [
        sessionLookup,
        { $unwind: "$session" },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      aggregate<{ _id: unknown; buckets: Bucket[] }>(COLLECTIONS.attendanceRecords, [
        sessionLookup,
        { $unwind: "$session" },
        { $group: { _id: "$courseOfferingId", buckets: { $push: { status: "$status", count: 1 } } } },
      ]),
      countStudentsBelowThreshold({ termId: input.termId ?? undefined }),
    ]);

    // A mutable literal: `AttendanceTally` is a readonly contract, which is correct for
    // callers but not for an accumulator.
    const tally = { ...zeroTally() };
    for (const row of statusRows) {
      const key = row._id as keyof typeof tally;
      if (key in tally) tally[key] = row.count;
    }

    const { policy } = await deps.settings.resolveAttendancePolicy({});
    const outcome = summariseAttendance(tally, policy);

    let subjectsBelowThreshold = 0;
    for (const row of subjectRows) {
      const subjectOutcome = summariseAttendance(tallyFromBuckets(row.buckets), policy);
      if (
        subjectOutcome.percentage !== null &&
        subjectOutcome.percentage < policy.minimumAttendancePercentage
      ) {
        subjectsBelowThreshold += 1;
      }
    }

    return {
      conducted: outcome.conducted,
      attended: outcome.attended,
      percentage: outcome.percentage,
      studentsBelowThreshold: belowThreshold,
      subjectsBelowThreshold,
    };
  }

  return {
    summariseStudent,
    institutionAttendance,

    async summariseManyOfferings(offeringIds, studentUserIds) {
      return loadOfferings(offeringIds, studentUserIds ?? []);
    },

    async summariseOffering(input) {
      const [batch] = await loadOfferings(
        [input.courseOfferingId],
        input.studentUserIds ? [...input.studentUserIds] : [],
      );
      if (!batch) {
        // Referential failure: the offering does not exist (or was archived).
        throw notFound("Course offering", input.courseOfferingId);
      }
      const students = [...batch.students].sort((a, b) => {
        const left = a.outcome.percentage ?? Number.POSITIVE_INFINITY;
        const right = b.outcome.percentage ?? Number.POSITIVE_INFINITY;
        return left - right || a.enrollmentNumber.localeCompare(b.enrollmentNumber);
      });
      const totals = summariseAttendance(batch.totals, batch.policy);
      const belowThreshold = students.filter((row) => row.outcome.standing === "short").length;

      return {
        offering: {
          id: batch.offering.id,
          courseCode: batch.offering.courseCode,
          courseTitle: batch.offering.courseTitle,
          sectionName: batch.offering.sectionName,
          termName: batch.offering.termName,
          credits: batch.offering.credits,
          instructors: [...batch.offering.instructors],
        },
        policy: batch.policy,
        totals: {
          sessionsHeld: batch.sessions.held,
          sessionsCancelled: batch.sessions.cancelled,
          sessionsDraft: batch.sessions.draft,
          conducted: totals.conducted,
          present: num(batch.totals.present),
          absent: num(batch.totals.absent),
          late: num(batch.totals.late),
          excused: num(batch.totals.excused),
          studentsEnrolled: batch.students.length,
          classPercentage: totals.percentage,
        },
        distribution: batch.distribution.map((entry) => ({ ...entry })),
        students: students.map((row) => ({
          studentUserId: row.studentUserId,
          enrollmentNumber: row.enrollmentNumber,
          fullName: row.fullName,
          conducted: row.outcome.conducted,
          attended: row.outcome.attended,
          present: num(row.tally.present),
          absent: num(row.tally.absent),
          late: num(row.tally.late),
          excused: num(row.tally.excused),
          percentage: row.outcome.percentage,
          requiredPercentage: row.outcome.requiredPercentage,
          standing: row.outcome.standing,
          classesNeededToRecover: row.outcome.recovery.classesNeededToRecover,
        })),
        belowThreshold,
        generatedAt: new Date().toISOString(),
      };
    },

    /**
     * Counts students who are below the requirement in **at least one** offering.
     *
     * The alternative — comparing a single institution-wide percentage — would
     * misreport a student who is comfortably above the requirement overall but
     * ineligible in one subject, which is precisely the case the shortage report
     * exists to surface.
     */
    countStudentsBelowThreshold,

    async historyForStudent(input) {
      const key = {
        group: CACHE_GROUPS.attendance,
        domain: attendanceDomains.historyForStudent(input.studentUserId),
        parts: [
          input.courseOfferingId ?? "all",
          input.termId ?? "all",
          input.from ?? "",
          input.to ?? "",
          input.status ?? "all",
          input.includeCancelled === false ? "held" : "with-cancelled",
          input.sortDir === "asc" ? "asc" : "desc",
          input.page ?? 1,
          input.pageSize ?? 25,
        ],
      } as const;
      const result = await deps.cache.getOrLoad(key, {
        ttlSeconds: summaryTtl,
        load: () => loadHistory(input),
      });
      return { ...result.value, cached: result.source === "cache" };
    },

    async subjectDetail(input) {
      const [meta] = await offeringMetaRows([input.offeringId]);
      if (!meta) throw notFound("Course offering", input.offeringId);
      const resolved = await deps.settings.resolveAttendancePolicy({
        courseOfferingId: input.offeringId,
        programmeId: toId(meta.programmeId) || null,
      });
      const summary = await summariseStudent({
        studentUserId: input.studentUserId,
        courseOfferingId: input.offeringId,
      });
      let subject = summary.subjects.find((entry) => entry.offering.id === input.offeringId);
      if (!subject) {
        // The student has no enrolment and no record; still answer with the real
        // offering labels rather than a 404, because "no classes yet" is a valid
        // academic state and the UI must be able to say so.
        const cancelledCounts = await cancelledRows({ courseOfferingId: input.offeringId });
        const tally: AttendanceTally = {
          ...zeroTally(),
          cancelled: cancelledCounts.get(input.offeringId) ?? 0,
        };
        subject = buildSubject(meta, tally, resolved.policy);
      }
      const history = await this.historyForStudent({
        studentUserId: input.studentUserId,
        courseOfferingId: input.offeringId,
        page: 1,
        pageSize: input.recentLimit ?? 10,
        includeCancelled: true,
      });
      return { summary: subject, policy: resolved.policy, recentSessions: history.rows };
    },
  };
}
