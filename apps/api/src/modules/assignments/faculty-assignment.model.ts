import { Schema, model } from "mongoose";

import { COLLECTIONS, baseSchemaOptions, type TimestampFields, type Types } from "../../infra/db/schema-conventions.js";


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

facultyAssignmentSchemaDefinition.index(
  { courseOfferingId: 1, role: 1 },
  { unique: true, partialFilterExpression: { isActive: true }, name: "uniq_active_role" },
);
facultyAssignmentSchemaDefinition.index({ facultyUserId: 1, isActive: 1 }, { name: "faculty_active" });
facultyAssignmentSchemaDefinition.index({ courseOfferingId: 1, isActive: 1 }, { name: "offering_active" });
facultyAssignmentSchemaDefinition.index({ departmentId: 1, isActive: 1 }, { name: "department_active" });


export const FacultyAssignmentModel = model<FacultyAssignmentFields>("FacultyAssignment", facultyAssignmentSchemaDefinition, COLLECTIONS.facultyAssignments);
