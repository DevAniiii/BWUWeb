import { Schema, model, type HydratedDocument, type InferSchemaType } from "mongoose";

import { ATTENDANCE_STATUSES } from "@ams/contracts";

import { COLLECTIONS, actorFields, baseSchemaOptions, versionField, type ActorFields, type TimestampFields, type Types, type VersionFields } from "../../infra/db/schema-conventions.js";

/**
 * Attendance records — one student's mark against one session.
 *
 * The unique index on `{ sessionId, studentUserId }` is the module's central
 * integrity guarantee: a student cannot hold two conflicting marks in one class.
 * Every write path therefore treats a duplicate-key error as "someone else saved
 * first" rather than as a value to overwrite silently.
 *
 * `courseOfferingId`, `sectionId` and `termId` are denormalised from the session so
 * a per-student subject summary is a single indexed range scan on this collection
 * rather than a join through every session. The denormalised copies are written
 * once, at insert time, from the session document, and are never accepted from a
 * client.
 *
 * There is deliberately no `countsAsAttended` column: whether a `late` mark counts
 * as attendance is a *policy* question that can change, and persisting the answer
 * would make a policy edit retroactively rewrite history. The domain service
 * recomputes it from the policy on every read.
 */
/** Per-student mark; mirrors `attendanceStatusSchema` in contracts. */
export type AttendanceStatusValue = "present" | "absent" | "late" | "excused";

export interface AttendanceRecordFields extends ActorFields, TimestampFields, VersionFields {
  sessionId: Types.ObjectId;
  courseOfferingId: Types.ObjectId;
  sectionId: Types.ObjectId;
  termId: Types.ObjectId;
  studentUserId: Types.ObjectId;
  enrolmentId: Types.ObjectId;
  status: AttendanceStatusValue;
  markedAt: Date;
  markedByUserId: Types.ObjectId | null;
  correctedAt: Date | null;
  correctedByUserId: Types.ObjectId | null;
  correctionReason: string | null;
  correctionCount: number;
}

const attendanceRecordSchema = new Schema<AttendanceRecordFields>(
  {
    sessionId: { type: "ObjectId", ref: "AttendanceSession", required: true },
    courseOfferingId: { type: "ObjectId", ref: "CourseOffering", required: true },
    sectionId: { type: "ObjectId", ref: "Section", required: true },
    termId: { type: "ObjectId", ref: "AcademicTerm", required: true },
    studentUserId: { type: "ObjectId", ref: "User", required: true },
    /** The enrolment this mark belongs to, retained so a dropped student stays auditable. */
    enrolmentId: { type: "ObjectId", ref: "Enrolment", required: true },

    status: {
      type: String,
      required: true,
      enum: ATTENDANCE_STATUSES as unknown as string[],
    },

    markedAt: { type: Date, required: true, default: () => new Date() },
    markedByUserId: { type: "ObjectId", ref: "User", default: null },

    correctedAt: { type: Date, default: null },
    correctedByUserId: { type: "ObjectId", ref: "User", default: null },
    correctionReason: { type: String, default: null, maxlength: 500 },
    /** Incremented on every correction; surfaced so a repeatedly amended mark is visible. */
    correctionCount: { type: Number, required: true, default: 0, min: 0 },

    ...versionField,
    ...actorFields,
  },
  baseSchemaOptions,
);

/**
 * Indexes, each justified by a query the module actually issues.
 *
 *  - `uniq_session_student` — the database-level guarantee of one mark per student
 *    per session, and the access path for loading a whole roster's marks.
 *  - `student_offering_status` — the per-student per-subject tally aggregation:
 *    one index range scan per student, no join through sessions.
 *  - `student_term` — the student history list, which is scoped to a term.
 *  - `offering_student` — a student's detail within one offering, used by the
 *    subject drawer and the course report's per-student lookup.
 */
attendanceRecordSchema.index(
  { sessionId: 1, studentUserId: 1 },
  { unique: true, name: "uniq_session_student" },
);
attendanceRecordSchema.index(
  { studentUserId: 1, courseOfferingId: 1, status: 1 },
  { name: "student_offering_status" },
);
attendanceRecordSchema.index({ studentUserId: 1, termId: 1 }, { name: "student_term" });
attendanceRecordSchema.index({ courseOfferingId: 1, studentUserId: 1 }, { name: "offering_student" });

export type AttendanceRecordDocument = HydratedDocument<
  InferSchemaType<typeof attendanceRecordSchema>
>;

export const AttendanceRecordModel = model(
  "AttendanceRecord",
  attendanceRecordSchema,
  COLLECTIONS.attendanceRecords,
);
