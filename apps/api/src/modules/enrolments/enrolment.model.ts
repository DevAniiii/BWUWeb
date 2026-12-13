import { Schema, model } from "mongoose";

import { COLLECTIONS, baseSchemaOptions, type TimestampFields, type Types } from "../../infra/db/schema-conventions.js";

/**
 * Enrolments — who is on the roster of an offering.
 *
 * An enrolment is the join between a student and a course offering. It is the
 * authority for "may this student's attendance be recorded / may this mark be
 * entered for them", so it is never deleted: dropping a subject sets `status` and
 * appends the reason and the actor, which keeps the withdrawal auditable and makes
 * "was this student enrolled when the mark was published?" answerable.
 *
 * Structural identifiers (`sectionId`, `termId`, `programmeId`, `batchId`) are
 * denormalised from the student's profile and the offering so that a roster query
 * is one indexed range scan rather than a four-collection join.
 *
 * Field names and indexes here are a frozen cross-module contract: the attendance
 * and assessment modules read the roster through this collection.
 */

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

// The database-level duplicate guard. Bulk enrolment deliberately tolerates the
// duplicate-key error it raises (see the enrolment service) rather than probing
// first, because a probe-then-insert race is exactly how a student ends up on a
// roster twice.
enrolmentSchemaDefinition.index(
  { courseOfferingId: 1, studentUserId: 1 },
  { unique: true, name: "uniq_offering_student" },
);
// "My subjects this term" — the student portal's entry point.
enrolmentSchemaDefinition.index({ studentUserId: 1, status: 1, termId: 1 }, { name: "student_status_term" });
// The roster query — the hottest read in the product; also serves the count that
// reconciles `course_offerings.enrolledCount`.
enrolmentSchemaDefinition.index({ courseOfferingId: 1, status: 1 }, { name: "offering_status" });

export const EnrolmentModel = model<EnrolmentFields>("Enrolment", enrolmentSchemaDefinition, COLLECTIONS.enrolments);
