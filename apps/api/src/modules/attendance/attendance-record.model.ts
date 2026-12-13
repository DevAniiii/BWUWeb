import { Schema, model, type HydratedDocument, type InferSchemaType } from "mongoose";

import { ATTENDANCE_STATUSES } from "@ams/contracts";

import { COLLECTIONS, actorFields, baseSchemaOptions, versionField, type ActorFields, type TimestampFields, type Types, type VersionFields } from "../../infra/db/schema-conventions.js";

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
    correctionCount: { type: Number, required: true, default: 0, min: 0 },

    ...versionField,
    ...actorFields,
  },
  baseSchemaOptions,
);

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
