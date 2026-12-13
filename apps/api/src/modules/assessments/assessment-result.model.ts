import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import type { ResultStatus } from "@ams/contracts";

import {
  COLLECTIONS,
  actorFields,
  baseSchemaOptions,
  versionField,
} from "../../infra/db/schema-conventions.js";

/**
 * One student's outcome for one assessment.
 *
 * The status is the load-bearing field. `marks` is non-null **only** when the
 * status is `graded`; the other three statuses describe *why* there is no mark and
 * are not interchangeable:
 *
 * | status          | meaning                                   | scored as zero?          |
 * |-----------------|-------------------------------------------|--------------------------|
 * | `graded`        | assessed; `marks` holds the result         | —                        |
 * | `absent`        | decided: did not sit the assessment        | per component treatment  |
 * | `not_submitted` | decided: did not hand the work in          | per component treatment  |
 * | `not_graded`    | outstanding — genuinely unknown            | **never**                |
 *
 * `not_graded` is excluded from every denominator by `@ams/domain`, so a
 * provisional total can only be an upper bound. Writing `marks: 0` for a student
 * whose paper has not been looked at would tell them they failed work that has not
 * been assessed; the service therefore nulls the mark for any non-graded status.
 *
 * `version` is the explicit optimistic-concurrency counter the marks grid echoes
 * back as `expectedVersion`. The unique index on `{ assessmentId, studentUserId }`
 * is the database-level duplicate guard: two concurrent grid saves can race on the
 * application check, and only the index can settle it.
 *
 * The document interface is explicit rather than inferred; see the note in
 * `assessment-definition.model.ts`.
 */

export interface AssessmentResultFields {
  assessmentId: Types.ObjectId;
  courseOfferingId: Types.ObjectId;
  studentUserId: Types.ObjectId;
  enrolmentId: Types.ObjectId;
  termId: Types.ObjectId;

  status: ResultStatus;
  /**
   * Present only for `graded`. `max: 1000` is the contract ceiling; the
   * assessment's own maximum is enforced by the validator and the service.
   */
  marks: number | null;
  /** Whether the row participates in the internal total (scheme-driven). */
  countsTowardsTotal: boolean;

  gradedAt: Date | null;
  gradedByUserId: Types.ObjectId | null;
  /**
   * Stamped when the row becomes visible to the student. Deliberately retained
   * through an unpublish so a correction's history stays complete: a student who
   * saw a mark on a date can still be told that they did.
   */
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

// The database-level duplicate guard: one result per student per assessment.
assessmentResultSchemaDefinition.index(
  { assessmentId: 1, studentUserId: 1 },
  { unique: true, name: "uniq_assessment_student" },
);
// Student self-service read path: all of one student's rows for an offering.
assessmentResultSchemaDefinition.index(
  { studentUserId: 1, courseOfferingId: 1 },
  { name: "student_offering" },
);
// Offering report aggregation: group by status within one offering.
assessmentResultSchemaDefinition.index(
  { courseOfferingId: 1, status: 1 },
  { name: "offering_status" },
);
// Completion / ungraded counts and the per-assessment summary aggregation.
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
