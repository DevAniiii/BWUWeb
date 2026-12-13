import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import { COLLECTIONS, actorFields, baseSchemaOptions } from "../../infra/db/schema-conventions.js";

/**
 * Faculty profile.
 *
 * Mirrors `student_profiles`: the account document owns credentials, this document
 * owns the employment facts. A faculty member's department is required because
 * every assignment check, roster query and report is scoped by department first;
 * an unplaced faculty member would be invisible to those queries and therefore
 * silently unable to teach anything.
 *
 * `employeeCode` is stored upper-cased for the same reason as the student
 * enrolment number — it is a sign-in identifier, so it must have exactly one
 * spelling and be reachable through a plain equality match on its unique index.
 *
 * The document interface is explicit for the reason given in
 * `student-profile.model.ts`: inferring the type through a widened `SchemaOptions`
 * value collapses it to `{}`.
 */

export const FACULTY_PROFILE_STATUSES = ["active", "archived"] as const;
export type FacultyProfileStatus = (typeof FACULTY_PROFILE_STATUSES)[number];

export interface FacultyProfileFields {
  userId: Types.ObjectId;
  employeeCode: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  designation: string | null;
  joiningDate: Date | null;
  departmentId: Types.ObjectId;
  photoUrl: string | null;
  status: FacultyProfileStatus;
  createdBy: Types.ObjectId | null;
  updatedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const facultyProfileSchema = new Schema<FacultyProfileFields>(
  {
    userId: { type: "ObjectId", ref: "User", required: true },
    employeeCode: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      maxlength: 80,
    },
    fullName: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, default: null, trim: true, lowercase: true, maxlength: 254 },
    phone: { type: String, default: null, trim: true, maxlength: 20 },
    designation: { type: String, default: null, trim: true, maxlength: 80 },
    joiningDate: { type: Date, default: null },
    departmentId: { type: "ObjectId", ref: "Department", required: true },
    photoUrl: { type: String, default: null, trim: true, maxlength: 2048 },

    status: {
      type: String,
      required: true,
      enum: FACULTY_PROFILE_STATUSES as unknown as string[],
      default: "active",
    },

    ...actorFields,
  },
  baseSchemaOptions,
);

facultyProfileSchema.index({ userId: 1 }, { unique: true, name: "uniq_user" });
facultyProfileSchema.index({ employeeCode: 1 }, { unique: true, name: "uniq_employee_code" });
facultyProfileSchema.index({ departmentId: 1, status: 1 }, { name: "department_status" });
facultyProfileSchema.index(
  { fullName: "text", employeeCode: "text" },
  { name: "faculty_profile_text", weights: { fullName: 10, employeeCode: 5 } },
);

export type FacultyProfileDocument = HydratedDocument<FacultyProfileFields>;

export const FacultyProfileModel = model<FacultyProfileFields>(
  "FacultyProfile",
  facultyProfileSchema,
  COLLECTIONS.facultyProfiles,
);
