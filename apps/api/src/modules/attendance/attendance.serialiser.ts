import type {
  AttendanceCounts,
  AttendanceHistoryEntry,
  AttendancePolicy,
  AttendanceRecordDto,
  AttendanceSessionDetail,
  AttendanceSessionDto,
  AttendanceStatus,
  SessionRosterEntry,
  SessionStatus,
  SessionSubmissionState,
} from "@ams/contracts";
import { applyPolicy, EMPTY_TALLY, type AttendanceTally } from "@ams/domain";

import { toCalendarDate, toId, toIso, toUserRef } from "../../infra/serialisation.js";

/**
 * Document → DTO mapping for attendance.
 *
 * DTOs are the only representation that crosses the network, so nothing here
 * spreads a document: every field is named, and fields the contract does not
 * declare (Mongoose internals, denormalised foreign keys, actor stamps) cannot
 * leak by accident when the schema grows. Dates are converted with the shared
 * `toIso` helper so the TypeScript type and the bytes on the wire agree.
 */

/** The offering labels every session DTO embeds. */
export interface AttendanceOfferingLabels {
  readonly id: string;
  readonly courseCode: string;
  readonly courseTitle: string;
  readonly sectionName: string;
  readonly termName: string;
}

/** Structural view of a session document, so lean rows and hydrated docs both fit. */
export interface AttendanceSessionSource {
  readonly _id: unknown;
  readonly courseOfferingId: unknown;
  readonly date: Date | string | null;
  readonly slot: string;
  readonly startTime?: string | null;
  readonly endTime?: string | null;
  readonly topic?: string | null;
  readonly status: string;
  readonly submissionState: string;
  readonly counts?: Partial<AttendanceCounts> | null;
  readonly submittedAt?: Date | null;
  readonly cancelledAt?: Date | null;
  readonly cancellationReason?: string | null;
  readonly createdAt?: Date | null;
  readonly updatedAt?: Date | null;
  readonly version?: number;
}

export interface AttendanceSessionDtoContext {
  readonly offering: AttendanceOfferingLabels;
  /** Populated `User` document for `markedByUserId`, when it was resolved. */
  readonly markedBy?: unknown;
  readonly cancelledBy?: unknown;
  readonly isLocked: boolean;
  readonly canEdit: boolean;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Contract-shaped counts, defaulting a missing snapshot to zeroes. */
export function toAttendanceCounts(value: Partial<AttendanceCounts> | null | undefined): AttendanceCounts {
  return {
    total: count(value?.total),
    present: count(value?.present),
    absent: count(value?.absent),
    late: count(value?.late),
    excused: count(value?.excused),
    unmarked: count(value?.unmarked),
  };
}

export function toAttendanceSessionDto(
  session: AttendanceSessionSource,
  context: AttendanceSessionDtoContext,
): AttendanceSessionDto {
  const offeringId = context.offering.id.length > 0 ? context.offering.id : toId(session.courseOfferingId);
  return {
    id: toId(session._id),
    offering: {
      id: offeringId,
      courseCode: context.offering.courseCode,
      courseTitle: context.offering.courseTitle,
      sectionName: context.offering.sectionName,
      termName: context.offering.termName,
    },
    date: toCalendarDate(session.date) ?? "1970-01-01",
    slot: session.slot,
    startTime: text(session.startTime),
    endTime: text(session.endTime),
    status: session.status as SessionStatus,
    submissionState: session.submissionState as SessionSubmissionState,
    topic: text(session.topic),
    counts: toAttendanceCounts(session.counts),
    markedBy: toUserRef(context.markedBy),
    submittedAt: toIso(session.submittedAt ?? null),
    cancelledAt: toIso(session.cancelledAt ?? null),
    cancelledBy: toUserRef(context.cancelledBy),
    cancellationReason: text(session.cancellationReason),
    isLocked: context.isLocked,
    canEdit: context.canEdit,
    version: count(session.version),
    createdAt: toIso(session.createdAt ?? null) ?? new Date(0).toISOString(),
    updatedAt: toIso(session.updatedAt ?? null) ?? new Date(0).toISOString(),
  };
}

export interface AttendanceRecordSource {
  readonly _id: unknown;
  readonly sessionId: unknown;
  readonly status: string;
  readonly markedAt: Date | null;
  readonly correctedAt?: Date | null;
  readonly correctionReason?: string | null;
  readonly version?: number;
}

export interface AttendanceRecordDtoContext {
  readonly student: { readonly id: string; readonly enrollmentNumber: string; readonly fullName: string };
  readonly policy: AttendancePolicy;
  readonly markedBy?: unknown;
  readonly correctedBy?: unknown;
}

/**
 * Whether a mark is credited as attendance under the active policy.
 *
 * The arithmetic is delegated to `@ams/domain` with a single-mark tally rather
 * than re-expressed here, so a policy change cannot make the badge disagree with
 * the percentage on the same screen.
 */
export function countsAsAttended(status: AttendanceStatus, policy: AttendancePolicy): boolean {
  const tally: AttendanceTally = { ...EMPTY_TALLY, [status]: 1 };
  return applyPolicy(tally, policy).attended === 1;
}

export function toAttendanceRecordDto(
  record: AttendanceRecordSource,
  context: AttendanceRecordDtoContext,
): AttendanceRecordDto {
  const status = record.status as AttendanceStatus;
  return {
    id: toId(record._id),
    sessionId: toId(record.sessionId),
    student: {
      id: context.student.id,
      enrollmentNumber: context.student.enrollmentNumber,
      fullName: context.student.fullName,
    },
    status,
    countsAsAttended: countsAsAttended(status, context.policy),
    markedAt: toIso(record.markedAt) ?? new Date(0).toISOString(),
    markedBy: toUserRef(context.markedBy),
    correctedAt: toIso(record.correctedAt ?? null),
    correctedBy: toUserRef(context.correctedBy),
    correctionReason: text(record.correctionReason),
    version: count(record.version),
  };
}

/** One roster row: the enrolled student plus whatever is already recorded. */
export interface SessionRosterEntrySource {
  readonly enrolmentId: unknown;
  readonly studentUserId: unknown;
  readonly enrollmentNumber: string;
  readonly fullName: string;
  readonly photoUrl?: string | null;
  readonly rollNumber?: string | null;
  readonly record?: {
    readonly _id?: unknown;
    readonly status?: string;
    readonly version?: number;
  } | null;
}

export function toSessionRosterEntry(entry: SessionRosterEntrySource): SessionRosterEntry {
  const record = entry.record ?? null;
  return {
    enrolmentId: toId(entry.enrolmentId),
    studentUserId: toId(entry.studentUserId),
    enrollmentNumber: entry.enrollmentNumber,
    fullName: entry.fullName,
    photoUrl: text(entry.photoUrl),
    rollNumber: text(entry.rollNumber),
    status: record?.status ? (record.status as AttendanceStatus) : null,
    recordId: record ? toId(record._id) : null,
    version: record ? count(record.version) : null,
  };
}

export function toAttendanceSessionDetail(
  session: AttendanceSessionDto,
  roster: readonly SessionRosterEntry[],
  policy: AttendancePolicy,
): AttendanceSessionDetail {
  return { session, roster: [...roster], policy };
}

/** A history row: a session, optionally joined to this student's mark. */
export interface AttendanceHistoryEntrySource {
  readonly sessionId: unknown;
  readonly date: Date | string | null;
  readonly slot: string;
  readonly startTime?: string | null;
  readonly sessionStatus: string;
  readonly topic?: string | null;
  readonly offering: { readonly id: string; readonly courseCode: string; readonly courseTitle: string };
  readonly record?: {
    readonly _id?: unknown;
    readonly status?: string;
    readonly correctedAt?: Date | null;
    readonly correctionReason?: string | null;
    readonly markedAt?: Date | null;
  } | null;
}

export function toAttendanceHistoryEntry(
  source: AttendanceHistoryEntrySource,
): AttendanceHistoryEntry {
  const record = source.record ?? null;
  const sessionId = toId(source.sessionId);
  return {
    id: record ? toId(record._id) : sessionId,
    sessionId,
    date: toCalendarDate(source.date) ?? "1970-01-01",
    slot: source.slot,
    startTime: text(source.startTime),
    sessionStatus: source.sessionStatus as SessionStatus,
    topic: text(source.topic),
    offering: {
      id: source.offering.id,
      courseCode: source.offering.courseCode,
      courseTitle: source.offering.courseTitle,
    },
    /** Null for a cancelled session, where no per-student mark exists. */
    status: record?.status ? (record.status as AttendanceStatus) : null,
    corrected: record?.correctedAt != null,
    correctionReason: text(record?.correctionReason),
    markedAt: toIso(record?.markedAt ?? null),
  };
}
