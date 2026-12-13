import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import type { ResultStatus } from "@ams/contracts";

import {
  COLLECTIONS,
  actorFields,
  baseSchemaOptions,
  versionField,
} from "../../infra/db/schema-conventions.js";


export interface AssessmentResultFields {
  assessmentId: Types.ObjectId;
  courseOfferingId: Types.ObjectId;
  studentUserId: Types.ObjectId;
  enrolmentId: Types.ObjectId;
  termId: Types.ObjectId;

  status: ResultStatus;
  marks: number | null;
  countsTowardsTotal: boolean;

  gradedAt: Date | null;
  gradedByUserId: Types.ObjectId | null;
  publishedAt: Date | null;

  revisionCount: number;
  lastCorrectionReason: string | null;

  version: number;
  createdBy: Types.ObjectId | null;
  updatedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const assessmentResultSchemaDefinition = new Schema<AssessmentResultFields>(
  {
    assessmentId: { type: "ObjectId", ref: "AssessmentDefinition", required: true },
    courseOfferingId: { type: "ObjectId", ref: "CourseOffering", required: true },
    studentUserId: { type: "ObjectId", ref: "User", required: true },
    enrolmentId: { type: "ObjectId", ref: "Enrolment", required: true },
    termId: { type: "ObjectId", ref: "AcademicTerm", required: true },

    status: {
      type: String,
      required: true,
      enum: ["graded", "absent", "not_submitted", "not_graded"],
      default: "not_graded",
    },
    marks: { type: Number, default: null, min: 0, max: 1000 },
    countsTowardsTotal: { type: Boolean, required: true, default: true },

    gradedAt: { type: Date, default: null },
    gradedByUserId: { type: "ObjectId", ref: "User", default: null },
    publishedAt: { type: Date, default: null },

    revisionCount: { type: Number, required: true, default: 0, min: 0 },
    lastCorrectionReason: { type: String, default: null, maxlength: 500 },

    ...versionField,
    ...actorFields,
  },
  baseSchemaOptions,
);

assessmentResultSchemaDefinition.index(
  { assessmentId: 1, studentUserId: 1 },
  { unique: true, name: "uniq_assessment_student" },
);
assessmentResultSchemaDefinition.index(
  { studentUserId: 1, courseOfferingId: 1 },
  { name: "student_offering" },
);
assessmentResultSchemaDefinition.index(
  { courseOfferingId: 1, status: 1 },
  { name: "offering_status" },
);
assessmentResultSchemaDefinition.index(
  { assessmentId: 1, status: 1 },
  { name: "assessment_status" },
);

export type AssessmentResultDocument = HydratedDocument<AssessmentResultFields>;

export const AssessmentResultModel = model<AssessmentResultFields>(
  "AssessmentResult",
  assessmentResultSchemaDefinition,
  COLLECTIONS.assessmentResults,
);
