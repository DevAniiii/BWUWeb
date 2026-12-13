import type { SchemaOptions, Types } from "mongoose";

/**
 * Shared Mongoose schema conventions.
 *
 * Three settings are applied to every collection, and each is a deliberate
 * integrity choice rather than a default:
 *
 *  - `strict: 'throw'`. By default Mongoose silently drops fields it does not know
 *    about. That turns a typo into data loss — you set `attendenceStatus` and the
 *    write succeeds having changed nothing. Throwing surfaces the mistake at the
 *    point of the bug instead of months later in a report.
 *
 *  - `minimize: false`. Prevents Mongoose from stripping empty objects, which
 *    would make a document's stored shape depend on its values and break
 *    aggregation pipelines that address nested fields.
 *
 *  - `versionKey: false`. Mongoose's `__v` is not used; optimistic concurrency is
 *    implemented with an explicit, application-visible `version` field that clients
 *    receive and echo back, because the client has to participate in the protocol
 *    for it to prevent lost updates.
 */
export const baseSchemaOptions: SchemaOptions = {
  timestamps: true,
  versionKey: false,
  minimize: false,
  strict: "throw",
  toJSON: { virtuals: false, getters: false },
  toObject: { virtuals: false, getters: false },
};

/** Explicit optimistic-concurrency counter, present on mutating academic records. */
export const versionField = {
  version: { type: Number, required: true, default: 0, min: 0 },
} as const;

/**
 * Archive metadata. Academic records are archived rather than deleted so that a
 * student's history survives progression between terms and so that an
 * administrator can always answer "what did this look like before?".
 */
export const archiveFields = {
  status: { type: String, required: true, enum: ["active", "archived"], default: "active" },
  archivedAt: { type: Date, default: null },
  archivedBy: { type: "ObjectId", ref: "User", default: null },
  archiveReason: { type: String, default: null, maxlength: 500 },
} as const;

/**
 * The archive group also carries `status`, so a schema that spreads `archiveFields` must
 * not declare `status` itself — doing so would silently overwrite one of the two enums.
 */

/** Actor stamping, applied to records whose creation or modification matters. */
export const actorFields = {
  createdBy: { type: "ObjectId", ref: "User", default: null },
  updatedBy: { type: "ObjectId", ref: "User", default: null },
} as const;

/**
 * Typed field interfaces for the shared field groups.
 *
 * These exist because Mongoose cannot infer a schema's document type when the
 * definition object is built by spreading loosely-typed fragments: the generic
 * falls back to `{}`, and from that point on every `.lean()` result is `{}` and the
 * compiler can no longer check a single field access. Declaring the interfaces once
 * and reusing them through `extends` keeps the shared groups in exactly one place
 * while restoring full type inference across the data access layer.
 *
 * `Types.ObjectId` is correct for a referenced field on a *hydrated* document. Where
 * a `.lean()` result is consumed, the same interface applies because Mongoose
 * returns the raw driver value, which is also an ObjectId.
 */
export interface ArchiveFields {
  status: "active" | "archived";
  archivedAt: Date | null;
  archivedBy: Types.ObjectId | null;
  archiveReason: string | null;
}

export interface ActorFields {
  createdBy: Types.ObjectId | null;
  updatedBy: Types.ObjectId | null;
}

/** Present on every schema using `timestamps: true` in `baseSchemaOptions`. */
export interface TimestampFields {
  createdAt: Date;
  updatedAt: Date;
}

/** Optimistic-concurrency counter, present on mutating academic records. */
export interface VersionFields {
  version: number;
}

export type { Types };

/** Collection names, declared once so indexes and scripts cannot drift. */
export const COLLECTIONS = {
  users: "users",
  studentProfiles: "student_profiles",
  facultyProfiles: "faculty_profiles",
  passwordResetTokens: "password_reset_tokens",
  departments: "departments",
  programmes: "programmes",
  academicYears: "academic_years",
  academicTerms: "academic_terms",
  batches: "batches",
  sections: "sections",
  courses: "courses",
  courseOfferings: "course_offerings",
  facultyAssignments: "faculty_assignments",
  enrolments: "enrolments",
  timetableEntries: "timetable_entries",
  classOccurrences: "class_occurrences",
  calendarEntries: "calendar_entries",
  attendanceSessions: "attendance_sessions",
  attendanceRecords: "attendance_records",
  assessmentDefinitions: "assessment_definitions",
  assessmentResults: "assessment_results",
  assessmentResultRevisions: "assessment_result_revisions",
  announcements: "announcements",
  announcementReads: "announcement_reads",
  notifications: "notifications",
  correctionRequests: "correction_requests",
  auditLogs: "audit_logs",
  institutionalSettings: "institutional_settings",
  attendancePolicies: "attendance_policies",
  assessmentSchemes: "assessment_schemes",
  importBatches: "import_batches",
  jobs: "jobs",
} as const;

export type CollectionName = (typeof COLLECTIONS)[keyof typeof COLLECTIONS];
