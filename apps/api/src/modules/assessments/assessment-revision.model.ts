import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import type { ResultStatus } from "@ams/contracts";

import { COLLECTIONS, baseSchemaOptions } from "../../infra/db/schema-conventions.js";

/**
 * Immutable correction history for a published assessment result.
 *
 * Why this exists separately from the audit log: an audit log has its own
 * retention policy (`auditLogRetentionDays`, default five years) and is written for
 * governance, not for answering a student's question. "What mark did you show me,
 * and when did it change?" is an academic record, and it has to survive whatever
 * happens to the audit log. So every change made to a result *after it was first
 * published* appends a document here, and there is no update or delete path for
 * this collection anywhere in the application.
 *
 * `wasPublished` records whether the row was student-visible at the moment of the
 * change. A correction to a draft row is still recorded — the history is complete
 * either way — but a correction to a row a student has already seen is the one that
 * matters when a dispute is investigated.
 *
 * The document interface is explicit rather than inferred; see the note in
 * `assessment-definition.model.ts`.
 */

export interface AssessmentRevisionFields {
  resultId: Types.ObjectId;
  assessmentId: Types.ObjectId;
  studentUserId: Types.ObjectId;
  courseOfferingId: Types.ObjectId;

  /** Null when the row did not exist before (a first-time entry). */
  previousStatus: ResultStatus | null;
  previousMarks: number | null;
  newStatus: ResultStatus;
  newMarks: number | null;
  reason: string | null;
  changedByUserId: Types.ObjectId | null;
  /** Whether the row was visible to the student when it changed. */
  wasPublished: boolean;
  at: Date;
}

const assessmentRevisionSchemaDefinition = new Schema<AssessmentRevisionFields>(
  {
    resultId: { type: "ObjectId", ref: "AssessmentResult", required: true },
    assessmentId: { type: "ObjectId", ref: "AssessmentDefinition", required: true },
    studentUserId: { type: "ObjectId", ref: "User", required: true },
    courseOfferingId: { type: "ObjectId", ref: "CourseOffering", required: true },

    previousStatus: {
      type: String,
      default: null,
      enum: ["graded", "absent", "not_submitted", "not_graded"],
    },
    previousMarks: { type: Number, default: null, min: 0 },
    newStatus: {
      type: String,
      required: true,
      enum: ["graded", "absent", "not_submitted", "not_graded"],
    },
    newMarks: { type: Number, default: null, min: 0 },
    reason: { type: String, default: null, maxlength: 500 },
    changedByUserId: { type: "ObjectId", ref: "User", default: null },
    wasPublished: { type: Boolean, required: true, default: false },
    at: { type: Date, required: true, default: () => new Date() },
  },
  // No timestamps: `at` is the academic event time and the two must not diverge.
  { ...baseSchemaOptions, timestamps: false },
);

// "The history of this one mark", newest first.
assessmentRevisionSchemaDefinition.index({ resultId: 1, at: -1 }, { name: "result_at" });
// "Everything that changed for this assessment", newest first.
assessmentRevisionSchemaDefinition.index({ assessmentId: 1, at: -1 }, { name: "assessment_at" });
// "What changed for this student", newest first.
assessmentRevisionSchemaDefinition.index({ studentUserId: 1, at: -1 }, { name: "student_at" });

export type AssessmentRevisionDocument = HydratedDocument<AssessmentRevisionFields>;

export const AssessmentRevisionModel = model<AssessmentRevisionFields>(
  "AssessmentRevision",
  assessmentRevisionSchemaDefinition,
  COLLECTIONS.assessmentResultRevisions,
);
