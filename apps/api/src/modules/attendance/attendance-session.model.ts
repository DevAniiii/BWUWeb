import { Schema, model, type HydratedDocument, type InferSchemaType } from "mongoose";

import { SESSION_STATUSES, SESSION_SUBMISSION_STATES } from "@ams/contracts";

import { COLLECTIONS, actorFields, baseSchemaOptions, versionField, type ActorFields, type TimestampFields, type Types, type VersionFields } from "../../infra/db/schema-conventions.js";

/**
 * Attendance sessions — one class that was held, or was cancelled.
 *
 * Two modelling decisions carry the whole module:
 *
 *  1. **Cancellation is a session property.** A cancelled class was never held,
 *     so it is removed from every student's denominator and is never represented
 *     as a per-student status. Otherwise one student in a class could be
 *     "cancelled" while another is "absent", which is meaningless.
 *
 *  2. **`slot` is part of the uniqueness key.** A course genuinely can run twice
 *     on one day — a lab plus a lecture, or a rescheduled double period — so the
 *     unique index is `{ courseOfferingId, date, slot }`. That permits the
 *     legitimate second class while still making an accidental duplicate an
 *     error the database itself refuses.
 *
 * `date` is stored as a `Date` pinned to UTC midnight of the class day. A calendar
 * day has no instant, but Mongo's date type does, so the convention that a stored
 * date is always UTC midnight keeps range queries (`$gte` / `$lte`) and index
 * ordering correct without a timezone in the key.
 */

/**
 * The embedded counts snapshot.
 *
 * This is a **denormalisation for list and grid screens only**: it saves the
 * faculty session list from aggregating every record just to render a badge.
 * Every percentage a user sees is recomputed from `attendance_records` by
 * `@ams/domain`, never read from here, so a briefly stale snapshot cannot change
 * an academic outcome.
 */
/** The denormalised count snapshot stored on a session, for list screens only. */
export interface AttendanceCountsFields {
  total: number;
  present: number;
  absent: number;
  late: number;
  excused: number;
  unmarked: number;
}

const countsSchema = new Schema<AttendanceCountsFields>(
  {
    total: { type: Number, required: true, default: 0, min: 0 },
    present: { type: Number, required: true, default: 0, min: 0 },
    absent: { type: Number, required: true, default: 0, min: 0 },
    late: { type: Number, required: true, default: 0, min: 0 },
    excused: { type: Number, required: true, default: 0, min: 0 },
    /** Students on the roster with no record against this session. */
    unmarked: { type: Number, required: true, default: 0, min: 0 },
  },
  { _id: false, versionKey: false },
);

export interface AttendanceSessionFields extends ActorFields, TimestampFields, VersionFields {
  courseOfferingId: Types.ObjectId;
  sectionId: Types.ObjectId;
  termId: Types.ObjectId;
  programmeId: Types.ObjectId;
  facultyUserId: Types.ObjectId;
  markedByUserId: Types.ObjectId | null;
  date: Date;
  slot: string;
  startTime: string | null;
  endTime: string | null;
  topic: string | null;
  status: "held" | "cancelled";
  submissionState: "draft" | "submitted";
  counts: AttendanceCountsFields;
  submittedAt: Date | null;
  cancelledAt: Date | null;
  cancelledByUserId: Types.ObjectId | null;
  cancellationReason: string | null;
  lockedAt: Date | null;
  lockedByUserId: Types.ObjectId | null;
}

const attendanceSessionSchema = new Schema<AttendanceSessionFields>(
  {
    courseOfferingId: { type: "ObjectId", ref: "CourseOffering", required: true },
    /** Denormalised from the offering so faculty and section screens filter without a join. */
    sectionId: { type: "ObjectId", ref: "Section", required: true },
    termId: { type: "ObjectId", ref: "AcademicTerm", required: true },
    programmeId: { type: "ObjectId", ref: "Programme", required: true },
    /** The instructor who opened the session. Scope checks key on this. */
    facultyUserId: { type: "ObjectId", ref: "User", required: true },
    /** The last writer of the roster; null until the first save. */
    markedByUserId: { type: "ObjectId", ref: "User", default: null },

    date: { type: Date, required: true },
    /** The period label (e.g. `P2`). Part of the uniqueness key, see module doc. */
    slot: { type: String, required: true, trim: true, maxlength: 20 },
    startTime: {
      type: String,
      default: null,
      match: /^([01]\d|2[0-3]):[0-5]\d$/,
    },
    endTime: {
      type: String,
      default: null,
      match: /^([01]\d|2[0-3]):[0-5]\d$/,
    },
    topic: { type: String, default: null, maxlength: 200 },

    status: {
      type: String,
      required: true,
      enum: SESSION_STATUSES as unknown as string[],
      default: "held",
    },
    submissionState: {
      type: String,
      required: true,
      enum: SESSION_SUBMISSION_STATES as unknown as string[],
      default: "draft",
    },

    counts: {
      type: countsSchema,
      required: true,
      default: () => ({ total: 0, present: 0, absent: 0, late: 0, excused: 0, unmarked: 0 }),
    },

    submittedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancelledByUserId: { type: "ObjectId", ref: "User", default: null },
    cancellationReason: { type: String, default: null, maxlength: 500 },
    /** Set when the correction window lapses or an administrator locks the session. */
    lockedAt: { type: Date, default: null },
    lockedByUserId: { type: "ObjectId", ref: "User", default: null },

    ...versionField,
    ...actorFields,
  },
  baseSchemaOptions,
);

/**
 * Indexes, each justified by a query the module actually issues.
 *
 *  - `uniq_offering_date_slot` — the database-level duplicate guard for
 *    `createSession`; without it two concurrent creates of the same period would
 *    both succeed.
 *  - `section_date` — the section calendar: "which classes has CSE-3A had?"
 *    (`listSessions` with `sectionId` + date order).
 *  - `faculty_date` — "my sessions, newest first" (`listSessions` with
 *    `facultyUserId`, and `mine: true`).
 *  - `term_submission` — the faculty to-do list: unsubmitted sessions in a term
 *    (`listSessions` with `termId` + `submissionState`, used by the dashboard).
 *  - `offering_date` — one course offering's session history, which the register
 *    export and the faculty course screen read in date order.
 *  - `status_date` — cancelled-session passes and the administrator feed filtered
 *    by status.
 *  - `date_desc` — the unscoped administrator feed sorted by date, which has no
 *    equality prefix to lean on; without it the default list would be an
 *    in-memory sort of the whole collection.
 */
attendanceSessionSchema.index(
  { courseOfferingId: 1, date: 1, slot: 1 },
  { unique: true, name: "uniq_offering_date_slot" },
);
attendanceSessionSchema.index({ sectionId: 1, date: -1 }, { name: "section_date" });
attendanceSessionSchema.index({ facultyUserId: 1, date: -1 }, { name: "faculty_date" });
attendanceSessionSchema.index({ termId: 1, submissionState: 1 }, { name: "term_submission" });
attendanceSessionSchema.index({ courseOfferingId: 1, date: -1 }, { name: "offering_date" });
attendanceSessionSchema.index({ status: 1, date: -1 }, { name: "status_date" });
attendanceSessionSchema.index({ date: -1 }, { name: "date_desc" });

export type AttendanceSessionDocument = HydratedDocument<
  InferSchemaType<typeof attendanceSessionSchema>
>;

export const AttendanceSessionModel = model(
  "AttendanceSession",
  attendanceSessionSchema,
  COLLECTIONS.attendanceSessions,
);
