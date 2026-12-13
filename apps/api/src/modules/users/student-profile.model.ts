import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import { COLLECTIONS, actorFields, baseSchemaOptions } from "../../infra/db/schema-conventions.js";

/**
 * Student academic profile.
 *
 * The account document (`users`) carries only what authentication needs. Every
 * academic fact about a student — their enrolment number, programme, batch and
 * section — lives here, keyed one-to-one by `userId`. Splitting the two is what
 * keeps the sign-in document small and free of personal data that the enrolment
 * workflow has no business reading, and it lets the registrar own this record
 * without ever touching credentials.
 *
 * `fullName` and `email` are deliberately denormalised from `users`. Rosters,
 * marksheets and exports are read far more often than an account is renamed, and
 * a display name that changed because somebody edited a login record would be a
 * correctness problem in an academic document. The administrator update path
 * writes both copies inside one transaction so they cannot diverge.
 *
 * Personal data is intentionally minimal: there is no national identifier, no
 * category or caste field and no bank detail. The portal needs an identity, a way
 * to contact the student and a guardian contact for attendance escalation — see
 * docs/architecture/database-schema.md.
 *
 * The document interface is declared explicitly and passed to `Schema<…>` rather
 * than derived with `InferSchemaType`. `baseSchemaOptions` is a widened
 * `SchemaOptions` value, and inferring through it collapses the raw document type
 * to `{}` — which silently removes every field from the type while leaving the
 * runtime schema intact. An explicit interface cannot drift silently: the schema
 * definition is checked against it, and the DTO serialiser is checked against it in
 * turn.
 */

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
  /** Optional: placement in a department is recorded for some programmes only. */
  departmentId: Types.ObjectId | null;
  programmeId: Types.ObjectId;
  batchId: Types.ObjectId;
  sectionId: Types.ObjectId;
  /** Roll number within the section, used for stable roster ordering. */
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
    /**
     * Upper-cased and trimmed by the schema, so the stored value has exactly one
     * spelling and the unique index is the authoritative duplicate guard. The
     * service normalises the input the same way before querying, which is what
     * makes "bwu2021001" and "BWU2021001" resolve to the same account without a
     * case-insensitive regex (which would defeat the index).
     */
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

/**
 * Indexes.
 *
 * `userId` and `enrollmentNumber` are unique because both are identity keys: the
 * enrolment number is also a sign-in identifier, so a duplicate would make
 * authentication ambiguous. The compound index serves the roster query the
 * attendance and assessment modules run — "every active student in this section"
 * — without a collection scan, and the text index backs administrator search.
 */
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
