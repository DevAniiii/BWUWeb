import { randomBytes } from "node:crypto";

import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import type { AssessmentState, AssessmentType } from "@ams/contracts";

import { COLLECTIONS, actorFields, baseSchemaOptions } from "../../infra/db/schema-conventions.js";


export interface AssessmentDefinitionFields {
  courseOfferingId: Types.ObjectId;
  sectionId: Types.ObjectId;
  termId: Types.ObjectId;
  programmeId: Types.ObjectId;

  componentKey: string | null;
  type: AssessmentType;
  title: string;
  sequence: number;
  maxMarks: number;
  weightagePercent: number | null;
  assessmentDate: Date | null;

  state: AssessmentState;
  instructions: string | null;
  publishedAt: Date | null;
  publishedByUserId: Types.ObjectId | null;

  archivedAt: Date | null;
  archiveReason: string | null;

  resultsVersion: string;

  createdBy: Types.ObjectId | null;
  updatedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const assessmentDefinitionSchemaDefinition = new Schema<AssessmentDefinitionFields>(
  {
    courseOfferingId: { type: "ObjectId", ref: "CourseOffering", required: true },
    sectionId: { type: "ObjectId", ref: "Section", required: true },
    termId: { type: "ObjectId", ref: "AcademicTerm", required: true },
    programmeId: { type: "ObjectId", ref: "Programme", required: true },

    componentKey: { type: String, default: null, trim: true, maxlength: 40 },
    type: { type: String, required: true, enum: ["ct1", "ct2", "assignment"] },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    sequence: { type: Number, required: true, min: 1, max: 50 },
    maxMarks: { type: Number, required: true, min: 0.01, max: 1000 },
    weightagePercent: { type: Number, default: null, min: 0, max: 100 },
    assessmentDate: { type: Date, default: null },

    state: {
      type: String,
      required: true,
      enum: ["draft", "published", "archived"],
      default: "draft",
    },
    instructions: { type: String, default: null, maxlength: 2000 },
    publishedAt: { type: Date, default: null },
    publishedByUserId: { type: "ObjectId", ref: "User", default: null },

    archivedAt: { type: Date, default: null },
    archiveReason: { type: String, default: null, maxlength: 500 },

    resultsVersion: {
      type: String,
      required: true,
      default: () => newResultsVersion(),
    },

    ...actorFields,
  },
  baseSchemaOptions,
);

assessmentDefinitionSchemaDefinition.index(
  { courseOfferingId: 1, type: 1, sequence: 1 },
  { unique: true, name: "uniq_offering_type_sequence" },
);
assessmentDefinitionSchemaDefinition.index(
  { courseOfferingId: 1, state: 1 },
  { name: "offering_state" },
);
assessmentDefinitionSchemaDefinition.index({ termId: 1, state: 1 }, { name: "term_state" });
assessmentDefinitionSchemaDefinition.index({ assessmentDate: -1 }, { name: "assessment_date_desc" });

export type AssessmentDefinitionDocument = HydratedDocument<AssessmentDefinitionFields>;

export const AssessmentDefinitionModel = model<AssessmentDefinitionFields>(
  "AssessmentDefinition",
  assessmentDefinitionSchemaDefinition,
  COLLECTIONS.assessmentDefinitions,
);

export function newResultsVersion(): string {
  return randomBytes(12).toString("hex");
}
