import { Schema, model } from "mongoose";

import { COLLECTIONS, baseSchemaOptions, type TimestampFields, type Types } from "../../infra/db/schema-conventions.js";


export interface EnrolmentFields extends TimestampFields {
  courseOfferingId: Types.ObjectId;
  studentUserId: Types.ObjectId;
  sectionId: Types.ObjectId;
  termId: Types.ObjectId;
  programmeId: Types.ObjectId;
  batchId: Types.ObjectId;
  status: "active" | "dropped" | "completed";
  enrolledAt: Date;
  enrolledBy: Types.ObjectId | null;
  droppedAt: Date | null;
  droppedBy: Types.ObjectId | null;
  dropReason: string | null;
}

const enrolmentSchemaDefinition = new Schema<EnrolmentFields>(
  {
    courseOfferingId: { type: "ObjectId", ref: "CourseOffering", required: true },
    studentUserId: { type: "ObjectId", ref: "User", required: true },
    sectionId: { type: "ObjectId", ref: "Section", required: true },
    termId: { type: "ObjectId", ref: "AcademicTerm", required: true },
    programmeId: { type: "ObjectId", ref: "Programme", required: true },
    batchId: { type: "ObjectId", ref: "Batch", required: true },
    status: {
      type: String,
      required: true,
      enum: ["active", "dropped", "completed"],
      default: "active",
    },
    enrolledAt: { type: Date, required: true, default: () => new Date() },
    enrolledBy: { type: "ObjectId", ref: "User", default: null },
    droppedAt: { type: Date, default: null },
    droppedBy: { type: "ObjectId", ref: "User", default: null },
    dropReason: { type: String, default: null, maxlength: 500 },
  },
  baseSchemaOptions,
);

enrolmentSchemaDefinition.index(
  { courseOfferingId: 1, studentUserId: 1 },
  { unique: true, name: "uniq_offering_student" },
);
enrolmentSchemaDefinition.index({ studentUserId: 1, status: 1, termId: 1 }, { name: "student_status_term" });
enrolmentSchemaDefinition.index({ courseOfferingId: 1, status: 1 }, { name: "offering_status" });

export const EnrolmentModel = model<EnrolmentFields>("Enrolment", enrolmentSchemaDefinition, COLLECTIONS.enrolments);
