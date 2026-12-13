import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import { COLLECTIONS, actorFields, baseSchemaOptions } from "../../infra/db/schema-conventions.js";


export const STUDENT_PROFILE_STATUSES = [
  "active",
  "graduated",
  "withdrawn",
  "archived",
] as const;
export type StudentProfileStatus = (typeof STUDENT_PROFILE_STATUSES)[number];

export interface StudentProfileFields {
  userId: Types.ObjectId;
  enrollmentNumber: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  dateOfBirth: Date | null;
  guardianName: string | null;
  guardianPhone: string | null;
  address: string | null;
  photoUrl: string | null;
  admissionYear: number;
  departmentId: Types.ObjectId | null;
  programmeId: Types.ObjectId;
  batchId: Types.ObjectId;
  sectionId: Types.ObjectId;
  rollNumber: string | null;
  status: StudentProfileStatus;
  createdBy: Types.ObjectId | null;
  updatedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const studentProfileSchema = new Schema<StudentProfileFields>(
  {
    userId: { type: "ObjectId", ref: "User", required: true },
    enrollmentNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      maxlength: 80,
    },
    fullName: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, default: null, trim: true, lowercase: true, maxlength: 254 },
    phone: { type: String, default: null, trim: true, maxlength: 20 },
    dateOfBirth: { type: Date, default: null },
    guardianName: { type: String, default: null, trim: true, maxlength: 120 },
    guardianPhone: { type: String, default: null, trim: true, maxlength: 20 },
    address: { type: String, default: null, trim: true, maxlength: 500 },
    photoUrl: { type: String, default: null, trim: true, maxlength: 2048 },

    admissionYear: { type: Number, required: true, min: 1900, max: 2200 },

    departmentId: { type: "ObjectId", ref: "Department", default: null },
    programmeId: { type: "ObjectId", ref: "Programme", required: true },
    batchId: { type: "ObjectId", ref: "Batch", required: true },
    sectionId: { type: "ObjectId", ref: "Section", required: true },
    rollNumber: { type: String, default: null, trim: true, maxlength: 40 },

    status: {
      type: String,
      required: true,
      enum: STUDENT_PROFILE_STATUSES as unknown as string[],
      default: "active",
    },

    ...actorFields,
  },
  baseSchemaOptions,
);

studentProfileSchema.index({ userId: 1 }, { unique: true, name: "uniq_user" });
studentProfileSchema.index({ enrollmentNumber: 1 }, { unique: true, name: "uniq_enrollment_number" });
studentProfileSchema.index(
  { programmeId: 1, batchId: 1, sectionId: 1, status: 1 },
  { name: "programme_batch_section_status" },
);
studentProfileSchema.index(
  { fullName: "text", enrollmentNumber: "text" },
  { name: "student_profile_text", weights: { fullName: 10, enrollmentNumber: 5 } },
);

export type StudentProfileDocument = HydratedDocument<StudentProfileFields>;

export const StudentProfileModel = model<StudentProfileFields>(
  "StudentProfile",
  studentProfileSchema,
  COLLECTIONS.studentProfiles,
);
