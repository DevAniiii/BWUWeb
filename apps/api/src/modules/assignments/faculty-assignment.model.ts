import { Schema, model } from "mongoose";

import { COLLECTIONS, baseSchemaOptions, type TimestampFields, type Types } from "../../infra/db/schema-conventions.js";

/**
 * Who teaches what.
 *
 * An assignment is a *period of responsibility*, not a column on the offering.
 * Ending one and starting a replacement appends history instead of overwriting it,
 * which is what allows the question "who was the primary instructor when this mark
 * was published?" to be answered years later.
 *
 * The unique index is therefore **partial**: it constrains only the documents whose
 * `isActive` is true, so one offering can have exactly one active primary and one
 * active co-instructor while retaining any number of ended predecessors.
 *
 * Field names and indexes here are a frozen cross-module contract: the attendance
 * and assessment modules resolve "offerings I teach" through this collection.
 */

export interface FacultyAssignmentFields extends TimestampFields {
  courseOfferingId: Types.ObjectId;
  facultyUserId: Types.ObjectId;
  departmentId: Types.ObjectId;
  role: "primary" | "co_faculty";
  assignedAt: Date;
  assignedBy: Types.ObjectId | null;
  isActive: boolean;
  endedAt: Date | null;
  endedBy: Types.ObjectId | null;
  endReason: string | null;
}

const facultyAssignmentSchemaDefinition = new Schema<FacultyAssignmentFields>(
  {
    courseOfferingId: { type: "ObjectId", ref: "CourseOffering", required: true },
    facultyUserId: { type: "ObjectId", ref: "User", required: true },
    /** Denormalised from the faculty profile at assignment time. */
    departmentId: { type: "ObjectId", ref: "Department", required: true },
    role: { type: String, required: true, enum: ["primary", "co_faculty"], default: "primary" },
    assignedAt: { type: Date, required: true, default: () => new Date() },
    assignedBy: { type: "ObjectId", ref: "User", default: null },
    isActive: { type: Boolean, required: true, default: true },
    endedAt: { type: Date, default: null },
    endedBy: { type: "ObjectId", ref: "User", default: null },
    endReason: { type: String, default: null, maxlength: 500 },
  },
  baseSchemaOptions,
);

// At most one active holder per role per offering, while ended assignments remain
// as history. Both properties fall out of a single partial unique index.
facultyAssignmentSchemaDefinition.index(
  { courseOfferingId: 1, role: 1 },
  { unique: true, partialFilterExpression: { isActive: true }, name: "uniq_active_role" },
);
// "My teaching assignments" — the faculty dashboard's entry point.
facultyAssignmentSchemaDefinition.index({ facultyUserId: 1, isActive: 1 }, { name: "faculty_active" });
// Instructors of one offering, active only.
facultyAssignmentSchemaDefinition.index({ courseOfferingId: 1, isActive: 1 }, { name: "offering_active" });
// Department-scoped assignment reports.
facultyAssignmentSchemaDefinition.index({ departmentId: 1, isActive: 1 }, { name: "department_active" });


export const FacultyAssignmentModel = model<FacultyAssignmentFields>("FacultyAssignment", facultyAssignmentSchemaDefinition, COLLECTIONS.facultyAssignments);
