import { Schema, model } from "mongoose";

import { COLLECTIONS, actorFields, archiveFields, baseSchemaOptions, type ActorFields, type ArchiveFields, type TimestampFields, type Types} from "../../infra/db/schema-conventions.js";

/**
 * The course catalogue.
 *
 * A course is the *definition* of a subject — "CSE201 Data Structures", four
 * credits, owned by a department — and is reusable for as long as the curriculum
 * keeps it. It deliberately carries no term, section or instructor: those belong to
 * a `course_offering`, which is what attendance and marks hang off. Keeping the two
 * apart is what lets the same subject be taught to four sections in one term by
 * four instructors while still reading as one subject on every transcript.
 *
 * Courses are archived, never deleted, because historical offerings and the marks
 * recorded against them must keep resolving their subject.
 */

/** Teaching form of a course definition; mirrors `courseTypeSchema` in contracts. */
export type CourseType = "theory" | "practical" | "project" | "tutorial";

export interface CourseFields extends ArchiveFields, ActorFields, TimestampFields {
  code: string;
  title: string;
  description: string | null;
  departmentId: Types.ObjectId;
  credits: number;
  courseType: CourseType;
  contactHoursPerWeek: number | null;
}

const courseSchemaDefinition = new Schema<CourseFields>(
  {
    code: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      minlength: 2,
      maxlength: 24,
    },
    title: { type: String, required: true, trim: true, minlength: 2, maxlength: 200 },
    description: { type: String, default: null, trim: true, maxlength: 2000 },
    departmentId: { type: "ObjectId", ref: "Department", required: true },
    credits: { type: Number, required: true, min: 0, max: 30 },
    courseType: {
      type: String,
      required: true,
      enum: ["theory", "practical", "project", "tutorial"],
      default: "theory",
    },
    /** Aggregate teaching hours per term; timetable planning only. */
    contactHoursPerWeek: { type: Number, default: null, min: 0, max: 40 },
    ...archiveFields,
    ...actorFields,
  },
  baseSchemaOptions,
);

// The course code is the identifier printed on every mark sheet; a duplicate would
// make two different subjects indistinguishable in reports.
courseSchemaDefinition.index({ code: 1 }, { unique: true, name: "uniq_code" });
// "Courses owned by this department" — the catalogue's primary drill-down.
courseSchemaDefinition.index({ departmentId: 1, status: 1 }, { name: "department_status" });
// Administrator search across the catalogue. `code` is weighted higher because a
// partial code ("CSE2") is how staff actually look a subject up.
courseSchemaDefinition.index(
  { title: "text", code: "text" },
  { name: "course_text", weights: { code: 10, title: 5 } },
);

export const CourseModel = model<CourseFields>("Course", courseSchemaDefinition, COLLECTIONS.courses);
