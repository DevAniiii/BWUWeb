import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import type { ResultStatus } from "@ams/contracts";

import { COLLECTIONS, baseSchemaOptions } from "../../infra/db/schema-conventions.js";


export interface AssessmentRevisionFields {
  resultId: Types.ObjectId;
  assessmentId: Types.ObjectId;
  studentUserId: Types.ObjectId;
  courseOfferingId: Types.ObjectId;

  previousStatus: ResultStatus | null;
  previousMarks: number | null;
  newStatus: ResultStatus;
  newMarks: number | null;
  reason: string | null;
  changedByUserId: Types.ObjectId | null;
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
  { ...baseSchemaOptions, timestamps: false },
);

assessmentRevisionSchemaDefinition.index({ resultId: 1, at: -1 }, { name: "result_at" });
assessmentRevisionSchemaDefinition.index({ assessmentId: 1, at: -1 }, { name: "assessment_at" });
assessmentRevisionSchemaDefinition.index({ studentUserId: 1, at: -1 }, { name: "student_at" });

export type AssessmentRevisionDocument = HydratedDocument<AssessmentRevisionFields>;

export const AssessmentRevisionModel = model<AssessmentRevisionFields>(
  "AssessmentRevision",
  assessmentRevisionSchemaDefinition,
  COLLECTIONS.assessmentResultRevisions,
);
