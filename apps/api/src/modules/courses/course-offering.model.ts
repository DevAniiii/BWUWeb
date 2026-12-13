import { Schema, model } from "mongoose";

import { COLLECTIONS, actorFields, archiveFields, baseSchemaOptions, type ArchiveFields, type ActorFields, type TimestampFields, type Types } from "../../infra/db/schema-conventions.js";

/**
 * Course offerings — the central transactional entity of the system.
 *
 * An offering is "CSE201, taught to B.Tech CSE 2023 Section A in Odd 2025 as a
 * lecture". Attendance sessions, assessment definitions and results all reference
 * the *offering*, never the course definition, which is what allows the same
 * subject to run independently for four sections with different instructors,
 * rosters and marks.
 *
 * `programmeId`, `batchId` and `departmentId` are denormalised from the section and
 * the course. They are always resolved server-side when the offering is created —
 * never taken from the request — because they decide which students may be enrolled
 * and which administrators may manage the offering.
 *
 * `enrolledCount` is a denormalised counter and is **only** ever changed by the
 * enrolment service (`$inc` on enrol and drop, and `reconcileEnrolledCount` for
 * repair). Nothing else may write it.
 *
 * Field names and indexes here are a frozen cross-module contract: the attendance,
 * assessment and reporting modules read this collection by name.
 */

/**
 * The assessment-scheme subdocument, inlined rather than referenced so that an
 * offering-level override is a point-in-time value: editing a scheme row later
 * cannot retroactively change how already-published marks were aggregated.
 */
const assessmentComponentSchemaDefinition = new Schema(
  {
    key: { type: String, required: true, trim: true, maxlength: 40 },
    type: { type: String, required: true, enum: ["ct1", "ct2", "assignment"] },
    label: { type: String, required: true, trim: true, maxlength: 60 },
    weightagePercent: { type: Number, required: true, min: 0, max: 100 },
    defaultMaxMarks: { type: Number, required: true, min: 0.01, max: 1000 },
    requiredCount: { type: Number, required: true, min: 1, max: 50, default: 1 },
    bestOfCount: { type: Number, default: null, min: 1, max: 50 },
    missingTreatment: {
      type: String,
      required: true,
      enum: ["zero", "exclude"],
      default: "zero",
    },
    requireComplete: { type: Boolean, required: true, default: false },
  },
  { _id: false, versionKey: false },
);

const assessmentSchemeEmbeddedSchema = new Schema(
  {
    components: {
      type: [assessmentComponentSchemaDefinition],
      required: true,
      validate: {
        validator: (value: unknown[]) => Array.isArray(value) && value.length > 0,
        message: "An assessment scheme needs at least one component",
      },
    },
    rounding: { type: String, required: true, enum: ["none", "half_up", "floor"], default: "half_up" },
    roundingPrecision: { type: Number, required: true, min: 0, max: 2, default: 2 },
    requireAllComponentsPublished: { type: Boolean, required: true, default: false },
  },
  { _id: false, versionKey: false },
);

/** How the subject is delivered; mirrors `offeringModeSchema` in contracts. */
export type OfferingMode = "lecture" | "lab" | "tutorial" | "project";

/** The embedded assessment-scheme override stored on an offering. */
export interface EmbeddedAssessmentScheme {
  components: Array<{
    key: string;
    type: "ct1" | "ct2" | "assignment";
    label: string;
    weightagePercent: number;
    defaultMaxMarks: number;
    requiredCount: number;
    bestOfCount: number | null;
    missingTreatment: "zero" | "exclude";
    requireComplete: boolean;
  }>;
  rounding: "none" | "half_up" | "floor";
  roundingPrecision: number;
  requireAllComponentsPublished: boolean;
}

export interface CourseOfferingFields extends ArchiveFields, ActorFields, TimestampFields {
  courseId: Types.ObjectId;
  termId: Types.ObjectId;
  sectionId: Types.ObjectId;
  programmeId: Types.ObjectId;
  batchId: Types.ObjectId;
  departmentId: Types.ObjectId;
  mode: OfferingMode;
  credits: number;
  assessmentSchemeOverride: EmbeddedAssessmentScheme | null;
  attendancePolicyOverrideId: Types.ObjectId | null;
  enrolledCount: number;
}

const courseOfferingSchemaDefinition = new Schema<CourseOfferingFields>(
  {
    courseId: { type: "ObjectId", ref: "Course", required: true },
    termId: { type: "ObjectId", ref: "AcademicTerm", required: true },
    sectionId: { type: "ObjectId", ref: "Section", required: true },
    programmeId: { type: "ObjectId", ref: "Programme", required: true },
    batchId: { type: "ObjectId", ref: "Batch", required: true },
    departmentId: { type: "ObjectId", ref: "Department", required: true },
    mode: {
      type: String,
      required: true,
      enum: ["lecture", "lab", "tutorial", "project"],
      default: "lecture",
    },
    /** Defaults to the course definition's credits; an offering may override it. */
    credits: { type: Number, required: true, min: 0, max: 30 },
    assessmentSchemeOverride: { type: assessmentSchemeEmbeddedSchema, default: null },
    attendancePolicyOverrideId: { type: "ObjectId", ref: "AttendancePolicy", default: null },
    /** Denormalised; changed only by the enrolment service. */
    enrolledCount: { type: Number, required: true, default: 0, min: 0 },
    ...archiveFields,
    ...actorFields,
  },
  baseSchemaOptions,
);

// The same subject may be offered once per mode to a section in a term, but not
// twice — a duplicate offering would split the roster and the marks grid in two.
courseOfferingSchemaDefinition.index(
  { courseId: 1, termId: 1, sectionId: 1, mode: 1 },
  { unique: true, name: "uniq_course_term_section_mode" },
);
// The default administrator list: offerings of a term, newest first.
courseOfferingSchemaDefinition.index({ termId: 1, status: 1, createdAt: -1 }, { name: "term_status_created" });
// "What is this section studying this term?" — the student/faculty entry point.
courseOfferingSchemaDefinition.index({ sectionId: 1, termId: 1 }, { name: "section_term" });
// Offering history of one subject across terms.
courseOfferingSchemaDefinition.index({ courseId: 1, termId: -1 }, { name: "course_term" });

export const CourseOfferingModel = model<CourseOfferingFields>("CourseOffering", courseOfferingSchemaDefinition, COLLECTIONS.courseOfferings);
