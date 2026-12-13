import { Schema, model, type HydratedDocument, type InferSchemaType } from "mongoose";

import { SESSION_STATUSES, SESSION_SUBMISSION_STATES } from "@ams/contracts";

import { COLLECTIONS, actorFields, baseSchemaOptions, versionField, type ActorFields, type TimestampFields, type Types, type VersionFields } from "../../infra/db/schema-conventions.js";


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
    sectionId: { type: "ObjectId", ref: "Section", required: true },
    termId: { type: "ObjectId", ref: "AcademicTerm", required: true },
    programmeId: { type: "ObjectId", ref: "Programme", required: true },
    facultyUserId: { type: "ObjectId", ref: "User", required: true },
    markedByUserId: { type: "ObjectId", ref: "User", default: null },

    date: { type: Date, required: true },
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
    lockedAt: { type: Date, default: null },
    lockedByUserId: { type: "ObjectId", ref: "User", default: null },

    ...versionField,
    ...actorFields,
  },
  baseSchemaOptions,
);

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
