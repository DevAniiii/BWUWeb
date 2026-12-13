import { Types, type ClientSession } from "mongoose";

import {
  hasPermission,
  type AttendanceCounts,
  type AttendancePolicy,
  type AttendanceRecordDto,
  type AttendanceSessionDetail,
  type AttendanceSessionDto,
  type AttendanceSessionHistoryEntry,
  type AttendanceStatus,
  type CancelAttendanceSessionRequest,
  type CorrectAttendanceRecordRequest,
  type CreateAttendanceSessionRequest,
  type ListAttendanceSessionsQuery,
  type Permission,
  type SaveAttendanceRequest,
} from "@ams/contracts";

import { CACHE_GROUPS, attendanceDomains, type InvalidationPlan } from "../../infra/cache/domains.js";
import { COLLECTIONS } from "../../infra/db/schema-conventions.js";
import {
  academicRuleViolation,
  conflict,
  duplicateRecord,
  invalidStateTransition,
  notFound,
  permissionDenied,
  recordLocked,
  referentialIntegrity,
  scopeDenied,
} from "../../infra/errors/app-error.js";
import { withTransaction } from "../../infra/mongo.js";
import { toId } from "../../infra/serialisation.js";
import type { AuthenticatedPrincipal } from "../../types/express.js";
import { FacultyAssignmentModel } from "../assignments/faculty-assignment.model.js";
import { AuditLogModel } from "../audit/audit.model.js";
import { CourseOfferingModel } from "../courses/course-offering.model.js";
import { EnrolmentModel } from "../enrolments/enrolment.model.js";
import { StudentProfileModel } from "../users/student-profile.model.js";
import { UserModel } from "../users/user.model.js";
import type { Deps } from "../module-deps.js";
import { AttendanceRecordModel } from "./attendance-record.model.js";
import { AttendanceSessionModel } from "./attendance-session.model.js";
import { loadOfferingLabels } from "./attendance-summary.service.js";
import {
  toAttendanceRecordDto,
  toAttendanceSessionDetail,
  toAttendanceSessionDto,
  toSessionRosterEntry,
  type AttendanceOfferingLabels,
} from "./attendance.serialiser.js";

/**
 * Attendance writes.
 *
 * This service owns the write path; `attendance-summary.service.ts` owns the read
 * and aggregation path. The split exists because the two have different failure
 * modes: a write must be transactional and pessimistically scoped, while a read
 * must be set-based and cacheable.
 *
 * Three rules are enforced here and nowhere else:
 *
 *  1. **Scope, not just permission.** Holding `attendance:record:write` says "may
 *     mark attendance"; it does not say "may mark attendance *here*". Every
 *     mutation resolves an active `FacultyAssignmentModel` for the offering (or
 *     the administrator role) before touching a document.
 *
 *  2. **Optimistic concurrency is mandatory on roster saves.** Two instructors
 *     editing one class from two devices is a real workflow; the second save must
 *     fail loudly (`CONFLICT`) rather than silently overwrite the first.
 *
 *  3. **Cache invalidation runs only after the transaction commits.** A plan is
 *     applied once the database has accepted the write, never inside the
 *     transaction, so a rolled-back write cannot leave a cold or wrong cache.
 */

export interface RequestAuditContext {
  readonly requestId?: string | null;
  readonly ipAddress?: string | null;
  readonly userAgent?: string | null;
}

export interface ListSessionsResult {
  readonly rows: AttendanceSessionDto[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface ExportRegisterRange {
  readonly from?: string | null;
  readonly to?: string | null;
}

export interface AttendanceService {
  createSession(
    input: CreateAttendanceSessionRequest,
    principal: AuthenticatedPrincipal,
    context?: RequestAuditContext,
  ): Promise<AttendanceSessionDto>;
  getSession(sessionId: string, principal: AuthenticatedPrincipal): Promise<AttendanceSessionDetail>;
  saveRoster(
    sessionId: string | null,
    input: SaveAttendanceRequest,
    principal: AuthenticatedPrincipal,
    context?: RequestAuditContext,
  ): Promise<AttendanceSessionDetail>;
  correctRecord(
    recordId: string,
    input: CorrectAttendanceRecordRequest,
    principal: AuthenticatedPrincipal,
    context?: RequestAuditContext,
  ): Promise<AttendanceRecordDto>;
  cancelSession(
    sessionId: string,
    input: CancelAttendanceSessionRequest,
    principal: AuthenticatedPrincipal,
    context?: RequestAuditContext,
  ): Promise<AttendanceSessionDto>;
  reopenSession(
    sessionId: string,
    principal: AuthenticatedPrincipal,
    context?: RequestAuditContext,
  ): Promise<AttendanceSessionDto>;
  sessionHistory(
    sessionId: string,
    principal: AuthenticatedPrincipal,
  ): Promise<AttendanceSessionHistoryEntry[]>;
  listSessions(
    query: ListAttendanceSessionsQuery,
    principal: AuthenticatedPrincipal,
  ): Promise<ListSessionsResult>;
  exportRegister(
    offeringId: string,
    range: ExportRegisterRange,
    principal: AuthenticatedPrincipal,
    context?: RequestAuditContext,
  ): Promise<{ fileName: string; csv: string }>;
  /**
   * Resource-scope guard for the report routes. The report itself is built by the
   * summary service; keeping the guard here means the scope rule has exactly one
   * implementation.
   */
  assertOfferingReadable(offeringId: string, principal: AuthenticatedPrincipal): Promise<void>;
}

// ————————————————————————————— Structural row types —————————————————————————————
// The frozen cross-module models are typed by their own modules; these narrow
// views describe exactly the fields attendance reads, which keeps a change in
// another module's schema from silently changing a comparison here.

type SessionRow = {
  _id: unknown;
  courseOfferingId: unknown;
  sectionId: unknown;
  termId: unknown;
  programmeId: unknown;
  facultyUserId: unknown;
  markedByUserId?: unknown;
  date: Date;
  slot: string;
  startTime?: string | null;
  endTime?: string | null;
  topic?: string | null;
  status: string;
  submissionState: string;
  counts?: Partial<AttendanceCounts> | null;
  submittedAt?: Date | null;
  cancelledAt?: Date | null;
  cancelledByUserId?: unknown;
  cancellationReason?: string | null;
  lockedAt?: Date | null;
  version: number;
  createdAt?: Date;
  updatedAt?: Date;
};

type RecordRow = {
  _id: unknown;
  sessionId: unknown;
  courseOfferingId: unknown;
  sectionId: unknown;
  termId: unknown;
  studentUserId: unknown;
  enrolmentId: unknown;
  status: string;
  markedAt: Date;
  markedByUserId?: unknown;
  correctedAt?: Date | null;
  correctedByUserId?: unknown;
  correctionReason?: string | null;
  correctionCount?: number;
  version: number;
};

type OfferingRow = {
  _id: unknown;
  courseId: unknown;
  termId: unknown;
  sectionId: unknown;
  programmeId: unknown;
  credits?: number;
  attendancePolicyOverrideId?: unknown;
};

type TermRow = {
  _id: unknown;
  code?: string;
  name?: string;
  startDate?: string | Date | null;
  endDate?: string | Date | null;
};

type EnrolmentRow = {
  _id: unknown;
  studentUserId: unknown;
  status?: string;
};

type RosterRow = {
  enrolmentId?: unknown;
  studentUserId: unknown;
  enrollmentNumber?: string;
  fullName?: string;
  photoUrl?: string | null;
  rollNumber?: string | null;
};

type UserRow = { _id: unknown; name?: string; email?: string };

type ProfileRow = { userId: unknown; fullName?: string; enrollmentNumber?: string };

type AuditRow = {
  _id: unknown;
  action: string;
  actorUserId?: unknown;
  actorName?: string | null;
  changes?: Array<{ field: string; before?: unknown; after?: unknown }>;
  reason?: string | null;
  requestId?: string | null;
  at: Date;
};

// ————————————————————————————— Helpers —————————————————————————————

function objectId(value: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(value)) {
    throw academicRuleViolation("An identifier in this request is not valid");
  }
  return new Types.ObjectId(value);
}

function optionalObjectId(value: unknown): Types.ObjectId | null {
  if (value instanceof Types.ObjectId) return value;
  const id = toId(value);
  return Types.ObjectId.isValid(id) ? new Types.ObjectId(id) : null;
}

function isAdministrator(principal: AuthenticatedPrincipal): boolean {
  return principal.roles.includes("admin") || principal.primaryRole === "admin";
}

function holds(principal: AuthenticatedPrincipal, permission: Permission): boolean {
  return hasPermission(principal.permissions, permission);
}

function assertPermission(principal: AuthenticatedPrincipal, permission: Permission): void {
  if (!holds(principal, permission)) throw permissionDenied(permission);
}

/** MongoDB duplicate-key violation (unique index). */
function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === 11000;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/**
 * `YYYY-MM-DD` → the `Date` pinned to UTC midnight. The stored instant is a
 * convention; the calendar day is what the academic rules are expressed in.
 */
function utcMidnight(calendarDate: string): Date {
  const parsed = new Date(`${calendarDate}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== calendarDate) {
    throw academicRuleViolation(`“${calendarDate}” is not a valid calendar date`);
  }
  return parsed;
}

/**
 * Renders a stored term boundary as a `YYYY-MM-DD` calendar day **in the
 * institution's timezone**. Term rows may hold either a calendar-day string (the
 * documented convention) or a BSON date, so both are handled; comparing in the
 * institution's zone is what makes "is this class inside the term?" correct for a
 * term boundary stored as an instant.
 */
function calendarDayInZone(value: string | Date | null | undefined, timeZone: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const year = pick("year");
  const month = pick("month");
  const day = pick("day");
  return year && month && day ? `${year}-${month}-${day}` : null;
}

/** True when `submittedAt` is older than the policy's correction window. */
function isSessionLocked(
  session: Pick<SessionRow, "submittedAt" | "lockedAt">,
  policy: AttendancePolicy,
  now: Date,
): boolean {
  if (session.lockedAt) return true;
  if (!session.submittedAt) return false;
  if (!policy.lockAfterCorrectionWindow) return false;
  const elapsedMs = now.getTime() - new Date(session.submittedAt).getTime();
  return elapsedMs > policy.correctionWindowHours * 3_600_000;
}

function isWithinCorrectionWindow(
  session: Pick<SessionRow, "submittedAt">,
  policy: AttendancePolicy,
  now: Date,
): boolean {
  if (!session.submittedAt) return true;
  if (!policy.lockAfterCorrectionWindow) return true;
  const elapsedMs = now.getTime() - new Date(session.submittedAt).getTime();
  return elapsedMs <= policy.correctionWindowHours * 3_600_000;
}

/** RFC-4180 cell: quote when the value contains a comma, quote or newline. */
function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function safeFileName(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "attendance";
}

function emptyCounts(): AttendanceCounts {
  return { total: 0, present: 0, absent: 0, late: 0, excused: 0, unmarked: 0 };
}

/** `YYYY-MM-DD` for a stored session date (UTC-midnight convention). */
function calendarDateOf(value: Date | string): string {
  if (typeof value === "string") return value.slice(0, 10);
  const iso = value.toISOString();
  return iso.slice(0, 10);
}

/** Human label for an audit entry: `<date> <slot>`. */
function sessionLabel(session: Pick<SessionRow, "date" | "slot">): string {
  return `${calendarDateOf(session.date)} ${session.slot}`.trim();
}

// ————————————————————————————— Service —————————————————————————————

export function createAttendanceService(deps: Deps): AttendanceService {
  async function loadSessionRow(sessionId: string): Promise<SessionRow> {
    const row = (await AttendanceSessionModel.findById(sessionId).lean()) as unknown as SessionRow | null;
    if (!row) throw notFound("Attendance session", sessionId);
    return row;
  }

  async function loadRecordRow(recordId: string): Promise<RecordRow> {
    const row = (await AttendanceRecordModel.findById(recordId).lean()) as unknown as RecordRow | null;
    if (!row) throw notFound("Attendance record", recordId);
    return row;
  }

  async function loadOfferingRow(offeringId: string): Promise<OfferingRow> {
    // Index: `course_offerings._id` primary key.
    const row = (await CourseOfferingModel.findById(offeringId).lean()) as unknown as OfferingRow | null;
    if (!row) throw notFound("Course offering", offeringId);
    return row;
  }

  async function loadTermRow(termId: unknown): Promise<TermRow | null> {
    const id = optionalObjectId(termId);
    if (!id) return null;
    // Index: `academic_terms._id` primary key.
    return await deps.mongo.connection
      .collection(COLLECTIONS.academicTerms)
      .findOne({ _id: id });
  }

  /** One indexed existence check: `faculty_assignments { facultyUserId, isActive }`. */
  async function isActiveInstructor(userId: string, offeringId: string): Promise<boolean> {
    const assignment = await FacultyAssignmentModel.exists({
      courseOfferingId: objectId(offeringId),
      facultyUserId: objectId(userId),
      isActive: true,
    });
    return assignment !== null;
  }

  /**
   * Resource scope for one offering: an active faculty assignment, or the
   * administrator role. Returns whether the caller is an instructor so the caller
   * can compute `canEdit` without a second query.
   */
  async function resolveScope(
    principal: AuthenticatedPrincipal,
    offeringId: string,
    adminBypassPermission?: Permission,
  ): Promise<{ isInstructor: boolean; isAdmin: boolean }> {
    const admin = isAdministrator(principal);
    const instructor = await isActiveInstructor(principal.userId, offeringId);
    if (!instructor && !(admin && (!adminBypassPermission || holds(principal, adminBypassPermission)))) {
      throw scopeDenied("You are not assigned to teach this course offering");
    }
    return { isInstructor: instructor, isAdmin: admin };
  }

  /**
   * The term boundary check. A class may only be opened inside the offering's
   * academic term; the comparison is done on calendar days in the institution's
   * timezone, never on raw instants.
   */

  /**
   * Enforces the recording window: attendance may only be recorded **on the day of the
   * class**, up to 23:59 in the institution's timezone.
   *
   * ## Why a same-day window rather than an open register
   *
   * A register filled in a week later is not a record of what happened; it is a
   * reconstruction. It also lets a faculty member wait until a student complains and then
   * write the outcome backwards. Restricting the window to the day itself keeps the register
   * contemporaneous, which is the property that makes an attendance percentage defensible.
   *
   * ## Which failures each message describes
   *
   * The check runs against the institution's local calendar day, not the server's UTC day,
   * so a class at 14:00 IST is still "today" at 23:59 IST even though it is already the next
   * day in UTC. Both directions are refused: a future date is not yet recordable, and a past
   * date has closed.
   *
   * ## What is *not* blocked
   *
   * An administrator correcting a historical record goes through the correction-request
   * path, which records a reason and an approval. This guard applies to ordinary faculty
   * entry, so closing the window does not make a genuine historical error unfixable — it
   * makes it fixable only with an audit trail.
   */
  async function assertWithinRecordingWindow(calendarDate: string): Promise<void> {
    const settings = await deps.settings.get();
    const zone = settings.institution.timezone;
    const today = calendarDayInZone(new Date(), zone);

    if (!today || calendarDate === today) return;

    if (calendarDate < today) {
      throw academicRuleViolation(
        `Attendance can only be recorded on the day of the class. ${calendarDate} has closed — ask an administrator to raise a correction if the register is genuinely missing.`,
        { date: calendarDate, today },
      );
    }

    throw academicRuleViolation(
      `Attendance cannot be recorded in advance. The register opens on ${calendarDate}.`,
      { date: calendarDate, today },
    );
  }

  async function assertDateWithinTerm(
    termId: unknown,
    calendarDate: string,
    requested: Date,
  ): Promise<void> {
    const [settings, term] = await Promise.all([deps.settings.get(), loadTermRow(termId)]);
    if (!term) throw referentialIntegrity("The course offering's academic term is missing");
    const zone = settings.institution.timezone;
    const start = calendarDayInZone(term.startDate, zone);
    const end = calendarDayInZone(term.endDate, zone);
    const requestedDay = calendarDayInZone(requested, zone) ?? calendarDate;
    if (start && requestedDay < start) {
      throw academicRuleViolation(
        `This class falls before the start of ${term.name ?? "the academic term"} (${start})`,
        { date: calendarDate, termStart: start },
      );
    }
    if (end && requestedDay > end) {
      throw academicRuleViolation(
        `This class falls after the end of ${term.name ?? "the academic term"} (${end})`,
        { date: calendarDate, termEnd: end },
      );
    }
  }

  /** The active roster joined to student identity, in ONE aggregation. */
  async function loadRoster(offeringId: string): Promise<RosterRow[]> {
    return await EnrolmentModel.aggregate([
      // Index: `enrolments` `{ courseOfferingId: 1, status: 1 }`.
      { $match: { courseOfferingId: objectId(offeringId), status: "active" } },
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
          enrolmentId: "$_id",
          studentUserId: 1,
          enrollmentNumber: { $arrayElemAt: ["$profiles.enrollmentNumber", 0] },
          fullName: { $arrayElemAt: ["$profiles.fullName", 0] },
          photoUrl: { $arrayElemAt: ["$profiles.photoUrl", 0] },
          rollNumber: { $arrayElemAt: ["$profiles.rollNumber", 0] },
        },
      },
      { $sort: { enrollmentNumber: 1 } },
    ]);
  }

  /** User references for a bounded set of identifiers, in one query. */
  async function loadUserRefs(ids: readonly unknown[]): Promise<Map<string, UserRow>> {
    const wanted = [...new Set(ids.map((value) => toId(value)).filter(isNonEmptyString))];
    const result = new Map<string, UserRow>();
    if (wanted.length === 0) return result;
    // Index: `users._id` primary key.
    const rows = (await UserModel.find({ _id: { $in: wanted.map((id) => objectId(id)) } }, { name: 1, email: 1 }).lean()) as unknown as UserRow[];
    for (const row of rows) result.set(toId(row._id), row);
    return result;
  }

  async function loadStudentIdentity(studentUserId: string): Promise<{
    id: string;
    enrollmentNumber: string;
    fullName: string;
  }> {
    // Index: `student_profiles.userId` unique.
    const profile = (await StudentProfileModel.findOne({ userId: objectId(studentUserId) }).lean()) as unknown as ProfileRow | null;
    if (profile) {
      return {
        id: studentUserId,
        enrollmentNumber: isNonEmptyString(profile.enrollmentNumber) ? profile.enrollmentNumber : "",
        fullName: isNonEmptyString(profile.fullName) ? profile.fullName : "",
      };
    }
    const user = (await UserModel.findById(studentUserId).lean()) as unknown as UserRow | null;
    return { id: studentUserId, enrollmentNumber: "", fullName: user?.name ?? "" };
  }

  /** Builds the full session detail (session + roster + policy). */
  async function buildSessionDetail(
    sessionId: string,
    principal: AuthenticatedPrincipal,
  ): Promise<AttendanceSessionDetail> {
    const session = await loadSessionRow(sessionId);
    const { isInstructor, isAdmin } = await resolveScope(principal, toId(session.courseOfferingId));

    const [labels, roster, records, policy, userRefs] = await Promise.all([
      loadOfferingLabels(deps, [toId(session.courseOfferingId)]),
      loadRoster(toId(session.courseOfferingId)),
      // Index: `attendance_records` unique `{ sessionId: 1, studentUserId: 1 }`.
      AttendanceRecordModel.find({ sessionId: objectId(toId(session._id)) }).lean() as unknown as Promise<RecordRow[]>,
      deps.settings.resolveAttendancePolicy({
        courseOfferingId: toId(session.courseOfferingId),
        programmeId: toId(session.programmeId) || null,
      }),
      // Bounded set of actor ids, resolved in one batched query.
      loadUserRefs([session.markedByUserId, session.cancelledByUserId].filter(Boolean)),
    ]);

    const recordByStudent = new Map(records.map((record) => [toId(record.studentUserId), record]));

    const now = new Date();
    const locked = isSessionLocked(session, policy.policy, now);
    const canEdit = locked
      ? isAdmin
      : isInstructor &&
        (session.submissionState === "draft" ||
          isWithinCorrectionWindow(session, policy.policy, now) ||
          holds(principal, "attendance:record:correct"));

    const offering: AttendanceOfferingLabels =
      labels.get(toId(session.courseOfferingId)) ?? {
        id: toId(session.courseOfferingId),
        courseCode: "",
        courseTitle: "",
        sectionName: "",
        termName: "",
      };

    return toAttendanceSessionDetail(
      toAttendanceSessionDto(session, {
        offering,
        markedBy: session.markedByUserId ? userRefs.get(toId(session.markedByUserId)) ?? null : null,
        cancelledBy: session.cancelledByUserId
          ? userRefs.get(toId(session.cancelledByUserId)) ?? null
          : null,
        isLocked: locked,
        canEdit,
      }),
      roster.map((row) =>
        toSessionRosterEntry({
          enrolmentId: row.enrolmentId,
          studentUserId: row.studentUserId,
          enrollmentNumber: isNonEmptyString(row.enrollmentNumber) ? row.enrollmentNumber : "",
          fullName: isNonEmptyString(row.fullName) ? row.fullName : "",
          photoUrl: row.photoUrl ?? null,
          rollNumber: row.rollNumber ?? null,
          record: recordByStudent.get(toId(row.studentUserId)) ?? null,
        }),
      ),
      policy.policy,
    );
  }

  /** Counts snapshot recomputed from the records after a write. */
  async function recomputeCounts(
    sessionObjectId: Types.ObjectId,
    offeringObjectId: Types.ObjectId,
    session: ClientSession | null,
  ): Promise<AttendanceCounts> {
    const [statusRows, rosterTotal] = await Promise.all([
      // Index: `attendance_records` unique `{ sessionId: 1, studentUserId: 1 }` prefix.
      AttendanceRecordModel.find({ sessionId: sessionObjectId }, { status: 1 }).session(session).lean() as Promise<
        Array<{ status: string }>
      >,
      // Index: `enrolments` `{ courseOfferingId: 1, status: 1 }`.
      EnrolmentModel.countDocuments({ courseOfferingId: offeringObjectId, status: "active" }).session(session),
    ]);
    const counts = emptyCounts();
    counts.total = rosterTotal;
    for (const row of statusRows) {
      if (row.status === "present") counts.present += 1;
      else if (row.status === "absent") counts.absent += 1;
      else if (row.status === "late") counts.late += 1;
      else if (row.status === "excused") counts.excused += 1;
    }
    counts.unmarked = Math.max(0, rosterTotal - statusRows.length);
    return counts;
  }

  /** Applies a cache plan; always called after the transaction has committed. */
  async function invalidate(plan: InvalidationPlan): Promise<void> {
    await deps.cache.invalidate(plan);
  }

  function invalidationForOffering(
    offeringId: string,
    studentUserIds: readonly string[],
  ): InvalidationPlan {
    const domains = studentUserIds.flatMap((studentUserId) => [
      { group: CACHE_GROUPS.attendance, domain: attendanceDomains.summaryForStudent(studentUserId) },
      { group: CACHE_GROUPS.attendance, domain: attendanceDomains.historyForStudent(studentUserId) },
    ]);
    return {
      groups: [CACHE_GROUPS.dashboards, CACHE_GROUPS.reports],
      domains: [
        ...domains,
        { group: CACHE_GROUPS.attendance, domain: attendanceDomains.sessionsForOffering(offeringId) },
        { group: CACHE_GROUPS.attendance, domain: attendanceDomains.reportForOffering(offeringId) },
      ],
    };
  }

  function dedupeRecords(
    records: SaveAttendanceRequest["records"],
  ): Array<{ studentUserId: string; status: AttendanceStatus }> {
    // Last write wins within a single request; the unique index still guarantees
    // one stored mark per student.
    const map = new Map<string, AttendanceStatus>();
    for (const record of records) map.set(record.studentUserId, record.status);
    return [...map.entries()].map(([studentUserId, status]) => ({ studentUserId, status }));
  }


  /**
   * Associates a submitted session with the class occurrence it fulfils, then resolves that
   * occurrence's reminders.
   *
   * ## How the occurrence is identified
   *
   * An occurrence is uniquely identified by `(courseOfferingId, scheduledDate, period)`. A
   * session is created by a faculty member who chooses an offering, a date and a period — the
   * same three facts — so the match is exact rather than heuristic. If no occurrence matches,
   * the register was entered for a class that is not on the timetable (a make-up class or an
   * ad-hoc session); the session is still valid, it simply has no scheduled class to settle,
   * and the reminder system will never have raised one for it in the first place.
   */
  async function linkOccurrenceAndResolve(sessionId: string): Promise<void> {
    const session = await AttendanceSessionModel.findById(sessionId).lean();
    if (!session) return;

    const { ClassOccurrenceModel } = await import("../timetable/class-occurrence.model.js");
    const dateKey = new Date(session.date).toISOString().slice(0, 10);
    const occurrence = await ClassOccurrenceModel.findOneAndUpdate(
      {
        courseOfferingId: session.courseOfferingId,
        // Stored as UTC midnight, matching the generator.
        scheduledDate: new Date(`${dateKey}T00:00:00.000Z`),
        period: session.slot,
        state: "scheduled",
      },
      { $set: { attendanceSessionId: session._id } },
      { returnDocument: "after" },
    );
    if (!occurrence) return;

    // Dynamically imported so the attendance module does not depend on the monitoring
    // service at module scope, which would create an import cycle through the timetable.
    const { createMonitoringService } = await import("../monitoring/monitoring.service.js");
    await createMonitoringService(deps).resolveForOccurrence(toId(occurrence._id));
  }


  return {
    async createSession(input, principal, context) {
      const offering = await loadOfferingRow(input.courseOfferingId);
      // An active instructor, or an administrator who can read any attendance.
      await resolveScope(principal, input.courseOfferingId, "attendance:read:any");

      const requestedDate = utcMidnight(input.date);
      await assertDateWithinTerm(offering.termId, input.date, requestedDate);
      await assertWithinRecordingWindow(input.date);

      const created = await withTransaction(
        deps.mongo,
        async (session) => {
          let document: { _id: unknown };
          try {
            // The unique index `{ courseOfferingId, date, slot }` is the duplicate
            // guard; probing first would leave a check-then-insert race.
            const [inserted] = await AttendanceSessionModel.create(
              [
                {
                  courseOfferingId: objectId(input.courseOfferingId),
                  sectionId: objectId(toId(offering.sectionId)),
                  termId: objectId(toId(offering.termId)),
                  programmeId: objectId(toId(offering.programmeId)),
                  facultyUserId: objectId(principal.userId),
                  markedByUserId: null,
                  date: requestedDate,
                  slot: input.slot,
                  startTime: input.startTime ?? null,
                  endTime: input.endTime ?? null,
                  topic: input.topic ?? null,
                  status: "held",
                  submissionState: "draft",
                  counts: emptyCounts(),
                  createdBy: objectId(principal.userId),
                  updatedBy: objectId(principal.userId),
                },
              ],
              { session: session ?? undefined },
            );
            document = inserted;
          } catch (error) {
            if (isDuplicateKeyError(error)) {
              throw duplicateRecord(
                `An attendance session already exists for this class and period (${input.slot})`,
                { slot: input.slot, date: input.date },
              );
            }
            throw error;
          }

          await deps.audit.record({
            action: "attendance.session_created",
            resourceType: "attendance_session",
            resourceId: toId(document._id),
            resourceLabel: `${input.date} ${input.slot}`,
            actor: { userId: principal.userId, role: principal.primaryRole, name: null },
            changes: [
              { field: "slot", before: null, after: input.slot },
              { field: "date", before: null, after: input.date },
            ],
            requestId: context?.requestId ?? null,
            ipAddress: context?.ipAddress ?? null,
            userAgent: context?.userAgent ?? null,
            session,
          });
          return toId(document._id);
        },
        { logger: deps.logger, label: "attendance.createSession" },
      );

      await invalidate(invalidationForOffering(input.courseOfferingId, []));

      const session = await loadSessionRow(created);
      const labels = await loadOfferingLabels(deps, [input.courseOfferingId]);
      return toAttendanceSessionDto(session, {
        offering:
          labels.get(input.courseOfferingId) ?? {
            id: input.courseOfferingId,
            courseCode: "",
            courseTitle: "",
            sectionName: "",
            termName: "",
          },
        isLocked: false,
        canEdit: true,
      });
    },

    async getSession(sessionId, principal) {
      return buildSessionDetail(sessionId, principal);
    },

    async saveRoster(sessionId, input, principal, context) {
      const now = new Date();
      const records = dedupeRecords(input.records);

      const existing = sessionId ? await loadSessionRow(sessionId) : null;
      const offeringId = existing ? toId(existing.courseOfferingId) : input.session?.courseOfferingId;
      if (!offeringId) {
        throw academicRuleViolation(
          "Describe the class (offering, date and period) to create its first attendance session",
        );
      }

      const { isInstructor, isAdmin } = await resolveScope(principal, offeringId);
      if (!isInstructor && !isAdmin) throw scopeDenied("You are not assigned to teach this course offering");

      const policyResolution = await deps.settings.resolveAttendancePolicy({
        courseOfferingId: offeringId,
        programmeId: existing ? toId(existing.programmeId) || null : null,
      });

      if (existing) {
        if (existing.status === "cancelled") {
          throw invalidStateTransition(
            "This class is cancelled, so its roster can no longer be submitted or edited",
          );
        }
        if (isSessionLocked(existing, policyResolution.policy, now) && !isAdmin) {
          throw recordLocked(
            "The correction window for this class has closed; raise a correction request instead",
          );
        }
      }

      // One `$in` round trip. Unknown students reject the whole request rather than
      // being silently skipped, so a client bug cannot produce a partial roster
      // the caller believes was saved.
      const enrolmentRows = (await EnrolmentModel.find({
        courseOfferingId: objectId(offeringId),
        status: "active",
        studentUserId: { $in: records.map((record) => objectId(record.studentUserId)) },
      }).lean()) as unknown as EnrolmentRow[];
      const enrolmentByStudent = new Map(enrolmentRows.map((row) => [toId(row.studentUserId), row]));
      const unknownStudents = records
        .map((record) => record.studentUserId)
        .filter((studentUserId) => !enrolmentByStudent.has(studentUserId));
      if (unknownStudents.length > 0) {
        throw academicRuleViolation(
          "Some students are not actively enrolled on this course offering",
          { studentUserIds: unknownStudents },
        );
      }

      const result = await withTransaction(
        deps.mongo,
        async (session) => {
          let current = existing;

          // A session can be created lazily by the first save. The unique index
          // still guards two devices racing to open the same period.
          if (!current) {
            const info = input.session;
            if (!info) {
              throw academicRuleViolation(
                "Describe the class (offering, date and period) to create its first attendance session",
              );
            }
            const offering = await loadOfferingRow(info.courseOfferingId);
            const requestedDate = utcMidnight(info.date);
            await assertDateWithinTerm(offering.termId, info.date, requestedDate);
            await assertWithinRecordingWindow(info.date);
            try {
              const [inserted] = await AttendanceSessionModel.create(
                [
                  {
                    courseOfferingId: objectId(info.courseOfferingId),
                    sectionId: objectId(toId(offering.sectionId)),
                    termId: objectId(toId(offering.termId)),
                    programmeId: objectId(toId(offering.programmeId)),
                    facultyUserId: objectId(principal.userId),
                    markedByUserId: principal.userId,
                    date: requestedDate,
                    slot: info.slot,
                    startTime: info.startTime ?? null,
                    endTime: info.endTime ?? null,
                    topic: info.topic ?? null,
                    status: "held",
                    submissionState: "draft",
                    counts: emptyCounts(),
                    createdBy: principal.userId,
                    updatedBy: principal.userId,
                  },
                ],
                { session: session ?? undefined },
              );
              current = inserted;
              await deps.audit.record({
                action: "attendance.session_created",
                resourceType: "attendance_session",
                resourceId: toId(current._id),
                resourceLabel: `${info.date} ${info.slot}`,
                actor: { userId: principal.userId, role: principal.primaryRole, name: null },
                changes: [{ field: "slot", before: null, after: info.slot }],
                requestId: context?.requestId ?? null,
                session,
              });
            } catch (error) {
              if (isDuplicateKeyError(error)) {
                throw duplicateRecord(
                  `An attendance session already exists for this class and period (${info.slot})`,
                  { slot: info.slot, date: info.date },
                );
              }
              throw error;
            }
          }

          const sessionObjectId = objectId(toId(current._id));
          const offeringObjectId = objectId(toId(current.courseOfferingId));

          // Compare-and-swap per record: the update filter carries the version we
          // read inside this transaction, so a concurrent save loses loudly.
          const existingRecords = (await AttendanceRecordModel.find({ sessionId: sessionObjectId })
            .session(session)
            .lean()) as unknown as RecordRow[];
          const existingByStudent = new Map(
            existingRecords.map((record) => [toId(record.studentUserId), record]),
          );
          const changes: Array<{ studentUserId: string; from: string | null; to: string }> = [];

          for (const item of records) {
            const enrolment = enrolmentByStudent.get(item.studentUserId);
            if (!enrolment) continue;
            const record = existingByStudent.get(item.studentUserId);
            if (record) {
              if (record.status === item.status) continue;
              const updated = await AttendanceRecordModel.findOneAndUpdate(
                { _id: record._id, version: record.version },
                {
                  $set: {
                    status: item.status,
                    markedAt: now,
                    markedByUserId: objectId(principal.userId),
                    updatedBy: principal.userId,
                  },
                  $inc: { version: 1 },
                },
                { new: true, session },
              );
              if (!updated) {
                throw conflict("This roster was changed by someone else. Reload and apply your changes.");
              }
              changes.push({ studentUserId: item.studentUserId, from: record.status, to: item.status });
            } else {
              try {
                await AttendanceRecordModel.create(
                  [
                    {
                      sessionId: sessionObjectId,
                      courseOfferingId: offeringObjectId,
                      sectionId: objectId(toId(current.sectionId)),
                      termId: objectId(toId(current.termId)),
                      studentUserId: objectId(item.studentUserId),
                      enrolmentId: objectId(toId(enrolment._id)),
                      status: item.status,
                      markedAt: now,
                      markedByUserId: objectId(principal.userId),
                      createdBy: objectId(principal.userId),
                      updatedBy: objectId(principal.userId),
                    },
                  ],
                  { session: session ?? undefined },
                );
              } catch (error) {
                if (isDuplicateKeyError(error)) {
                  throw conflict("This roster was changed by someone else. Reload and apply your changes.");
                }
                throw error;
              }
              changes.push({ studentUserId: item.studentUserId, from: null, to: item.status });
            }
          }

          // The counts snapshot is a denormalisation for list screens; it is
          // recomputed from the records after the write, never incremented.
          const counts = await recomputeCounts(sessionObjectId, offeringObjectId, session);

          // `mode: "draft"` never demotes a submitted roster: a draft save after
          // submission must not hide already-published marks from students.
          const submissionState =
            input.mode === "submit"
              ? "submitted"
              : current.submissionState === "submitted"
                ? "submitted"
                : "draft";
          const setFields: Record<string, unknown> = {
            counts,
            submissionState,
            markedByUserId: objectId(principal.userId),
            updatedBy: principal.userId,
          };
          if (input.mode === "submit" && !current.submittedAt) setFields.submittedAt = now;

          const filter: Record<string, unknown> = { _id: sessionObjectId };
          if (input.expectedVersion !== undefined) filter.version = input.expectedVersion;
          const updatedSession = await AttendanceSessionModel.findOneAndUpdate(
            filter,
            { $set: setFields, $inc: { version: 1 } },
            { new: true, session },
          );
          if (!updatedSession) {
            throw conflict("This roster was changed by someone else. Reload and apply your changes.");
          }

          await deps.audit.record({
            action: input.mode === "submit" ? "attendance.roster_submitted" : "attendance.roster_drafted",
            resourceType: "attendance_session",
            resourceId: toId(sessionObjectId),
            resourceLabel: sessionLabel(current),
            actor: { userId: principal.userId, role: principal.primaryRole, name: null },
            changes: [
              ...(current.submissionState !== submissionState
                ? [{ field: "submissionState", before: current.submissionState, after: submissionState }]
                : []),
              ...changes.map((change) => ({
                field: `record_status:${change.studentUserId}`,
                before: change.from,
                after: change.to,
              })),
            ],
            requestId: context?.requestId ?? null,
            ipAddress: context?.ipAddress ?? null,
            userAgent: context?.userAgent ?? null,
            session,
          });

          return {
            sessionId: toId(sessionObjectId),
            affectedStudentIds: records.map((record) => record.studentUserId),
          };
        },
        { logger: deps.logger, label: "attendance.saveRoster" },
      );

      // Only after the commit: a rolled-back save must not invalidate anything.
      await invalidate(invalidationForOffering(offeringId, result.affectedStudentIds));

      /**
       * Link the submission back to the scheduled class it fulfils, and settle any
       * attendance reminder that was raised for it.
       *
       * This is deliberately after the commit and deliberately non-fatal: the register is
       * saved and the students' records are correct, so a failure to update the monitoring
       * bookkeeping must not turn a successful submission into an error. The monitoring pass
       * repairs it on its next run, because it resolves reminders for any occurrence whose
       * session reads `submitted`.
       */
      if (input.mode === "submit") {
        try {
          await linkOccurrenceAndResolve(result.sessionId);
        } catch (error) {
          deps.logger.warn(
            { err: error, sessionId: result.sessionId },
            "attendance submitted but monitoring bookkeeping failed; the next pass will repair it",
          );
        }
      }

      return buildSessionDetail(result.sessionId, principal);
    },

    async correctRecord(recordId, input, principal, context) {
      const reason = input.reason.trim();
      if (reason.length < 3) {
        throw academicRuleViolation("Give a reason for the correction");
      }
      assertPermission(principal, "attendance:record:correct");
      const record = await loadRecordRow(recordId);
      const session = await loadSessionRow(toId(record.sessionId));
      const offeringId = toId(session.courseOfferingId);
      const { isAdmin } = await resolveScope(principal, offeringId);

      if (session.status === "cancelled") {
        throw invalidStateTransition("This class is cancelled, so it has no live attendance to correct");
      }
      const policyResolution = await deps.settings.resolveAttendancePolicy({
        courseOfferingId: offeringId,
        programmeId: toId(session.programmeId) || null,
      });
      if (isSessionLocked(session, policyResolution.policy, new Date()) && !isAdmin) {
        throw recordLocked(
          "The correction window for this class has closed; raise a correction request instead",
        );
      }

      const now = new Date();
      const updated = await withTransaction(
        deps.mongo,
        async (dbSession) => {
          const filter: Record<string, unknown> = { _id: objectId(recordId) };
          if (input.expectedVersion !== undefined) filter.version = input.expectedVersion;
          const document = await AttendanceRecordModel.findOneAndUpdate(
            filter,
            {
              $set: {
                status: input.status,
                correctedAt: now,
                correctedByUserId: objectId(principal.userId),
                correctionReason: reason,
                markedByUserId: objectId(principal.userId),
                updatedBy: principal.userId,
              },
              $inc: { version: 1, correctionCount: 1 },
            },
            { new: true, session: dbSession },
          );
          if (!document) {
            throw conflict("This mark was changed by someone else. Reload and apply your changes.");
          }

          const counts = await recomputeCounts(
            objectId(toId(session._id)),
            objectId(offeringId),
            dbSession,
          );
          await AttendanceSessionModel.updateOne(
            { _id: objectId(toId(session._id)) },
            { $set: { counts, updatedBy: objectId(principal.userId) } },
            { session: dbSession ?? undefined },
          );

          await deps.audit.record({
            action: "attendance.record_corrected",
            // The history endpoint reads one session's trail, so the correction is
            // recorded against the session and names the student inside the change.
            resourceType: "attendance_session",
            resourceId: toId(session._id),
            resourceLabel: sessionLabel(session),
            actor: { userId: principal.userId, role: principal.primaryRole, name: null },
            changes: [
              {
                field: `record_status:${toId(record.studentUserId)}`,
                before: record.status,
                after: input.status,
              },
            ],
            reason,
            requestId: context?.requestId ?? null,
            ipAddress: context?.ipAddress ?? null,
            userAgent: context?.userAgent ?? null,
            session: dbSession,
          });

          return document;
        },
        { logger: deps.logger, label: "attendance.correctRecord" },
      );

      await invalidate(invalidationForOffering(offeringId, [toId(record.studentUserId)]));

      const [student, userRefs] = await Promise.all([
        loadStudentIdentity(toId(record.studentUserId)),
        loadUserRefs([updated.markedByUserId, updated.correctedByUserId].filter(Boolean)),
      ]);
      return toAttendanceRecordDto(updated, {
        student,
        policy: policyResolution.policy,
        markedBy: updated.markedByUserId ? userRefs.get(toId(updated.markedByUserId)) ?? null : null,
        correctedBy: updated.correctedByUserId
          ? userRefs.get(toId(updated.correctedByUserId)) ?? null
          : null,
      });
    },

    async cancelSession(sessionId, input, principal, context) {
      const session = await loadSessionRow(sessionId);
      const offeringId = toId(session.courseOfferingId);
      const { isAdmin } = await resolveScope(principal, offeringId);
      void isAdmin;
      if (session.status === "cancelled") {
        throw invalidStateTransition("This class is already cancelled");
      }

      const now = new Date();
      const result = await withTransaction(
        deps.mongo,
        async (dbSession) => {
          const updated = await AttendanceSessionModel.findOneAndUpdate(
            { _id: objectId(sessionId), status: "held" },
            {
              $set: {
                status: "cancelled",
                cancelledAt: now,
                cancelledByUserId: objectId(principal.userId),
                cancellationReason: input.reason,
                updatedBy: principal.userId,
              },
              $inc: { version: 1 },
            },
            { new: true, session: dbSession },
          );
          if (!updated) {
            throw conflict("This session was changed by someone else. Reload and try again.");
          }

          // The records are kept for history; only the session status excludes them
          // from every calculation. The snapshot is still recomputed so the list
          // screen and the records cannot disagree.
          const counts = await recomputeCounts(
            objectId(sessionId),
            objectId(offeringId),
            dbSession,
          );
          const records = (await AttendanceRecordModel.find({ sessionId: objectId(sessionId) })
            .session(dbSession)
            .lean()) as unknown as RecordRow[];
          await AttendanceSessionModel.updateOne(
            { _id: objectId(sessionId) },
            { $set: { counts } },
            { session: dbSession ?? undefined },
          );

          await deps.audit.record({
            action: "attendance.session_cancelled",
            resourceType: "attendance_session",
            resourceId: sessionId,
            resourceLabel: sessionLabel(session),
            actor: { userId: principal.userId, role: principal.primaryRole, name: null },
            changes: [{ field: "status", before: "held", after: "cancelled" }],
            reason: input.reason,
            requestId: context?.requestId ?? null,
            ipAddress: context?.ipAddress ?? null,
            userAgent: context?.userAgent ?? null,
            session: dbSession,
          });

          return {
            document: updated as unknown as SessionRow,
            studentIds: records.map((record) => toId(record.studentUserId)),
          };
        },
        { logger: deps.logger, label: "attendance.cancelSession" },
      );

      await invalidate(invalidationForOffering(offeringId, result.studentIds));

      const labels = await loadOfferingLabels(deps, [offeringId]);
      const userRefs = await loadUserRefs([result.document.cancelledByUserId].filter(Boolean));
      return toAttendanceSessionDto(result.document, {
        offering:
          labels.get(offeringId) ?? {
            id: offeringId,
            courseCode: "",
            courseTitle: "",
            sectionName: "",
            termName: "",
          },
        cancelledBy: result.document.cancelledByUserId
          ? userRefs.get(toId(result.document.cancelledByUserId)) ?? null
          : null,
        isLocked: true,
        canEdit: false,
      });
    },

    async reopenSession(sessionId, principal, context) {
      if (!isAdministrator(principal)) {
        throw permissionDenied("attendance:record:correct");
      }
      assertPermission(principal, "attendance:record:correct");
      const session = await loadSessionRow(sessionId);
      if (session.status === "cancelled") {
        throw invalidStateTransition("A cancelled class cannot be reopened for editing");
      }
      if (!session.submittedAt && !session.lockedAt) {
        throw invalidStateTransition("This session is already open for editing");
      }

      const updated = await withTransaction(
        deps.mongo,
        async (dbSession) => {
          const document = await AttendanceSessionModel.findOneAndUpdate(
            { _id: objectId(sessionId) },
            {
              $set: {
                submittedAt: null,
                lockedAt: null,
                lockedByUserId: null,
                updatedBy: principal.userId,
              },
              $inc: { version: 1 },
            },
            { new: true, session: dbSession },
          );
          if (!document) throw conflict("This session was changed by someone else. Reload and try again.");

          await deps.audit.record({
            action: "attendance.session_reopened",
            resourceType: "attendance_session",
            resourceId: sessionId,
            resourceLabel: sessionLabel(session),
            actor: { userId: principal.userId, role: principal.primaryRole, name: null },
            changes: [{ field: "submittedAt", before: session.submittedAt ?? null, after: null }],
            reason: null,
            requestId: context?.requestId ?? null,
            ipAddress: context?.ipAddress ?? null,
            userAgent: context?.userAgent ?? null,
            session: dbSession,
          });
          return document;
        },
        { logger: deps.logger, label: "attendance.reopenSession" },
      );

      const offeringId = toId(updated.courseOfferingId);
      await invalidate(invalidationForOffering(offeringId, []));

      const labels = await loadOfferingLabels(deps, [offeringId]);
      return toAttendanceSessionDto(updated, {
        offering:
          labels.get(offeringId) ?? {
            id: offeringId,
            courseCode: "",
            courseTitle: "",
            sectionName: "",
            termName: "",
          },
        isLocked: false,
        canEdit: true,
      });
    },

    async sessionHistory(sessionId, principal) {
      const session = await loadSessionRow(sessionId);
      await resolveScope(principal, toId(session.courseOfferingId));

      // Index: `audit_logs { resourceType: 1, resourceId: 1, at: -1 }`, traversed
      // backwards for chronological order. One query, no per-entry lookups.
      const entries = (await AuditLogModel.find({
        resourceType: "attendance_session",
        resourceId: new Types.ObjectId(toId(session._id)),
      })
        .sort({ at: 1 })
        .limit(200)
        .lean()) as unknown as AuditRow[];

      const actionMap: Partial<Record<string, AttendanceSessionHistoryEntry["action"]>> = {
        "attendance.session_created": "session_created",
        "attendance.roster_drafted": "roster_saved",
        "attendance.roster_submitted": "roster_submitted",
        "attendance.record_corrected": "record_corrected",
        "attendance.session_cancelled": "session_cancelled",
        "attendance.session_reopened": "session_reopened",
      };

      // One batched query resolves every student named by any entry on the page.
      const studentIds = new Set<string>();
      for (const entry of entries) {
        for (const change of entry.changes ?? []) {
          if (change.field.startsWith("record_status:")) {
            studentIds.add(change.field.slice("record_status:".length));
          }
        }
      }
      const nameByStudent = new Map<string, string>();
      if (studentIds.size > 0) {
        // Index: `student_profiles.userId` unique.
        const profiles = (await StudentProfileModel.find(
          { userId: { $in: [...studentIds].map((id) => objectId(id)) } },
          { userId: 1, fullName: 1 },
        ).lean()) as unknown as ProfileRow[];
        for (const profile of profiles) {
          nameByStudent.set(toId(profile.userId), profile.fullName ?? "");
        }
      }

      const result: AttendanceSessionHistoryEntry[] = [];
      for (const entry of entries) {
        const action = actionMap[entry.action];
        if (!action) continue;
        const changes = (entry.changes ?? []).slice(0, 50).map((change) => {
          if (change.field.startsWith("record_status:")) {
            const studentUserId = change.field.slice("record_status:".length);
            return {
              studentUserId,
              studentName: nameByStudent.get(studentUserId) ?? null,
              from: typeof change.before === "string" ? change.before : null,
              to: typeof change.after === "string" ? change.after : null,
            };
          }
          return {
            studentUserId: null,
            studentName: null,
            from: typeof change.before === "string" ? change.before : null,
            to: typeof change.after === "string" ? change.after : null,
          };
        });
        result.push({
          id: toId(entry._id),
          action,
          actor: entry.actorUserId
            ? {
                id: toId(entry.actorUserId),
                name: entry.actorName ?? "",
                email: null,
                photoUrl: null,
              }
            : null,
          at: new Date(entry.at).toISOString(),
          reason: entry.reason ?? null,
          changes,
          requestId: entry.requestId ?? null,
        });
      }
      return result;
    },

    async listSessions(query, principal) {
      const filter: Record<string, unknown> = {};
      if (query.courseOfferingId) filter.courseOfferingId = objectId(query.courseOfferingId);
      if (query.termId) filter.termId = objectId(query.termId);
      if (query.sectionId) filter.sectionId = objectId(query.sectionId);
      if (query.facultyUserId) filter.facultyUserId = objectId(query.facultyUserId);
      if (query.status) filter.status = query.status;
      if (query.submissionState) filter.submissionState = query.submissionState;
      if (query.from || query.to) {
        filter.date = {
          ...(query.from ? { $gte: utcMidnight(query.from) } : {}),
          ...(query.to ? { $lte: utcMidnight(query.to) } : {}),
        };
      }

      // `mine` and a caller without `attendance:read:any` both resolve to the
      // offerings the caller is actively assigned to. Index:
      // `faculty_assignments { facultyUserId: 1, isActive: 1 }`.
      const restrictToOwn = query.mine || !holds(principal, "attendance:read:any");
      if (restrictToOwn) {
        const assigned = (await FacultyAssignmentModel.find({
          facultyUserId: objectId(principal.userId),
          isActive: true,
        }).lean()) as unknown as Array<{ courseOfferingId: unknown }>;
        let allowed = assigned.map((row) => toId(row.courseOfferingId)).filter(isNonEmptyString);
        if (query.courseOfferingId) {
          allowed = allowed.filter((id) => id === query.courseOfferingId);
        }
        filter.courseOfferingId = { $in: allowed.map((id) => objectId(id)) };
        if (query.facultyUserId && query.facultyUserId !== principal.userId) {
          // Asking for another instructor's sessions within one's own offerings is
          // legitimate; the offering restriction above is the boundary.
          filter.facultyUserId = objectId(query.facultyUserId);
        }
      }

      const sortBy = query.sortBy === "createdAt" || query.sortBy === "updatedAt" ? query.sortBy : "date";
      const sortDir = query.sortDir === "asc" ? 1 : -1;
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 25;

      // Index: `{ courseOfferingId: 1, date: -1 }`, `{ sectionId: 1, date: -1 }`,
      // `{ facultyUserId: 1, date: -1 }`, `{ status: 1, date: -1 }` or, for the
      // unscoped administrator feed, `{ date: -1 }`. `$facet` returns the page and
      // the total in one round trip.
      const facets = (await AttendanceSessionModel.aggregate([
        { $match: filter },
        { $sort: { [sortBy]: sortDir, _id: sortDir } },
        {
          $facet: {
            rows: [{ $skip: (page - 1) * pageSize }, { $limit: pageSize }],
            total: [{ $count: "value" }],
          },
        },
      ])) as unknown as Array<{ rows: SessionRow[]; total: Array<{ value: number }> }>;
      const rows = facets[0]?.rows ?? [];
      const total = facets[0]?.total?.[0]?.value ?? 0;

      // Labels and user references are loaded in one batched query each, never per
      // row: `loadOfferingLabels` is a single aggregation over the page's ids.
      const offeringIds = [...new Set(rows.map((row) => toId(row.courseOfferingId)))];
      const [labels, userRefs] = await Promise.all([
        loadOfferingLabels(deps, offeringIds),
        loadUserRefs(
          rows.flatMap((row) => [row.markedByUserId, row.cancelledByUserId]).filter(Boolean),
        ),
      ]);

      // The policy decides the lock badge on the list, so it is resolved per
      // distinct offering on this page (the session carries its programme id, so
      // no extra query is needed for the resolution itself).
      const policyByOffering = new Map<string, AttendancePolicy>();
      for (const row of rows) {
        const offeringId = toId(row.courseOfferingId);
        if (policyByOffering.has(offeringId)) continue;
        const resolved = await deps.settings.resolveAttendancePolicy({
          courseOfferingId: offeringId,
          programmeId: toId(row.programmeId) || null,
        });
        policyByOffering.set(offeringId, resolved.policy);
      }

      const now = new Date();
      const dtos = rows.map((row) => {
        const offeringId = toId(row.courseOfferingId);
        const policy = policyByOffering.get(offeringId);
        const locked = policy ? isSessionLocked(row, policy, now) : row.lockedAt !== null;
        const isInstructor = toId(row.facultyUserId) === principal.userId;
        const canEdit = locked
          ? isAdministrator(principal)
          : isInstructor &&
            (row.submissionState === "draft" ||
              (policy ? isWithinCorrectionWindow(row, policy, now) : true) ||
              holds(principal, "attendance:record:correct"));
        return toAttendanceSessionDto(row, {
          offering:
            labels.get(offeringId) ?? {
              id: offeringId,
              courseCode: "",
              courseTitle: "",
              sectionName: "",
              termName: "",
            },
          markedBy: row.markedByUserId ? userRefs.get(toId(row.markedByUserId)) ?? null : null,
          cancelledBy: row.cancelledByUserId
            ? userRefs.get(toId(row.cancelledByUserId)) ?? null
            : null,
          isLocked: locked,
          canEdit,
        });
      });

      return { rows: dtos, total, page, pageSize };
    },

    async exportRegister(offeringId, range, principal, context) {
      assertPermission(principal, "attendance:export");
      await resolveScope(principal, offeringId);

      const dateFilter: Record<string, unknown> = {};
      if (range.from) dateFilter.$gte = utcMidnight(range.from);
      if (range.to) dateFilter.$lte = utcMidnight(range.to);

      // Index: `{ courseOfferingId: 1, date: -1 }` traversed forwards.
      const sessions = (await AttendanceSessionModel.find({
        courseOfferingId: objectId(offeringId),
        submissionState: "submitted",
        status: "held",
        ...(Object.keys(dateFilter).length > 0 ? { date: dateFilter } : {}),
      })
        .sort({ date: 1, slot: 1 })
        .lean()) as unknown as SessionRow[];

      const [roster, labels] = await Promise.all([
        loadRoster(offeringId),
        loadOfferingLabels(deps, [offeringId]),
      ]);
      const sessionIds = sessions.map((session) => optionalObjectId(session._id)).filter(
        (id): id is Types.ObjectId => id !== null,
      );

      const records =
        sessionIds.length === 0
          ? []
          : ((await AttendanceRecordModel.find(
              { sessionId: { $in: sessionIds } },
              { sessionId: 1, studentUserId: 1, status: 1 },
              // Index: `attendance_records` unique `{ sessionId: 1, studentUserId: 1 }`.
            ).lean()) as unknown as Array<{ sessionId: unknown; studentUserId: unknown; status: string }>);
      const statusByKey = new Map(
        records.map((record) => [`${toId(record.sessionId)}::${toId(record.studentUserId)}`, record.status]),
      );

      const header = [
        "Enrollment Number",
        "Student Name",
        ...sessions.map((session) => `${toId(session.date).slice(0, 10)} ${session.slot}`.trim()),
      ];
      const lines = [header.map(csvCell).join(",")];
      for (const student of roster) {
        const studentUserId = toId(student.studentUserId);
        const cells = sessions.map(
          (session) => statusByKey.get(`${toId(session._id)}::${studentUserId}`) ?? "",
        );
        lines.push(
          [
            isNonEmptyString(student.enrollmentNumber) ? student.enrollmentNumber : "",
            isNonEmptyString(student.fullName) ? student.fullName : "",
            ...cells,
          ]
            .map(csvCell)
            .join(","),
        );
      }

      const label = labels.get(offeringId);
      const code = label?.courseCode ?? offeringId;
      const suffix = [range.from ?? "start", range.to ?? "end"].join("_");
      const fileName = `${safeFileName(`attendance-register-${code}-${suffix}`)}.csv`;

      await deps.audit.record({
        action: "data.exported",
        resourceType: "course_offering",
        resourceId: offeringId,
        resourceLabel: label?.courseTitle ?? null,
        actor: { userId: principal.userId, role: principal.primaryRole, name: null },
        changes: [
          { field: "rows", before: null, after: String(roster.length) },
          { field: "sessions", before: null, after: String(sessions.length) },
        ],
        requestId: context?.requestId ?? null,
        ipAddress: context?.ipAddress ?? null,
        userAgent: context?.userAgent ?? null,
      });

      return { fileName, csv: lines.join("\r\n") };
    },

    async assertOfferingReadable(offeringId, principal) {
      await resolveScope(principal, offeringId);
    },
  };
}
