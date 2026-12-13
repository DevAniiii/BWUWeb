import { randomBytes } from "node:crypto";

import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import type { AssessmentState, AssessmentType } from "@ams/contracts";

import { COLLECTIONS, actorFields, baseSchemaOptions } from "../../infra/db/schema-conventions.js";

/**
 * Assessment definitions (CT-1, CT-2 and assignments only).
 *
 * A definition is the *slot* — "CT-1 for CS301 section A, term 2026-ODD, out of
 * 20" — not a student's mark. Splitting the two means the maximum, the weightage
 * and the publication state live in one place, so a mark can never be interpreted
 * against a different maximum than the one it was entered under.
 *
 * Two invariants are enforced by the database rather than by the service, because
 * they are the ones a concurrent request can otherwise break:
 *
 *  - `unique { courseOfferingId, type, sequence }` is the duplicate guard: a course
 *    cannot have two CT-1 slots both numbered 1. The service still translates the
 *    resulting duplicate-key error into a `duplicateRecord` AppError so the caller
 *    receives a usable message.
 *  - `resultsVersion` is a random token regenerated on every result write. A client
 *    that loaded a grid sends it back as `expectedDefinitionVersion`; a mismatch
 *    means the grid is stale (the maximum or the roster changed) and the save is
 *    rejected rather than silently reinterpreted.
 *
 * The document interface is declared explicitly and passed to `Schema<…>` rather
 * than derived with `InferSchemaType`. `baseSchemaOptions` is a widened
 * `SchemaOptions` value, and inferring through it collapses the raw document type
 * to `{}` — which silently removes every field from the type while leaving the
 * runtime schema intact. An explicit interface cannot drift silently.
 */

export interface AssessmentDefinitionFields {
  courseOfferingId: Types.ObjectId;
  /** Denormalised from the offering so term/section filters stay index-only. */
  sectionId: Types.ObjectId;
  termId: Types.ObjectId;
  programmeId: Types.ObjectId;

  /** Component key from the offering's scheme, e.g. `ct1` or `assignments`. */
  componentKey: string | null;
  type: AssessmentType;
  title: string;
  /** Ordering within a type: CT-1 is 1, the second assignment is 2, and so on. */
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

  /**
   * Random token, regenerated on every result write. Clients echo it back as
   * `expectedDefinitionVersion`; see the module comment above.
   */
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

// The duplicate guard. A course cannot define two CT-1 slots numbered 1.
assessmentDefinitionSchemaDefinition.index(
  { courseOfferingId: 1, type: 1, sequence: 1 },
  { unique: true, name: "uniq_offering_type_sequence" },
);
// Grid/list read path: definitions of one offering filtered by publication state.
assessmentDefinitionSchemaDefinition.index(
  { courseOfferingId: 1, state: 1 },
  { name: "offering_state" },
);
// Term dashboards and administrator workflow counters.
assessmentDefinitionSchemaDefinition.index({ termId: 1, state: 1 }, { name: "term_state" });
// "Most recent assessments" ordering.
assessmentDefinitionSchemaDefinition.index({ assessmentDate: -1 }, { name: "assessment_date_desc" });

export type AssessmentDefinitionDocument = HydratedDocument<AssessmentDefinitionFields>;

export const AssessmentDefinitionModel = model<AssessmentDefinitionFields>(
  "AssessmentDefinition",
  assessmentDefinitionSchemaDefinition,
  COLLECTIONS.assessmentDefinitions,
);

/** Generates the token used for `resultsVersion`; exported for tests and tooling. */
export function newResultsVersion(): string {
  return randomBytes(12).toString("hex");
}
