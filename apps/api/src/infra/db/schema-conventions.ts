import type { SchemaOptions, Types } from "mongoose";

export const baseSchemaOptions: SchemaOptions = {
  timestamps: true,
  versionKey: false,
  minimize: false,
  strict: "throw",
  toJSON: { virtuals: false, getters: false },
  toObject: { virtuals: false, getters: false },
};

export const versionField = {
  version: { type: Number, required: true, default: 0, min: 0 },
} as const;

export const archiveFields = {
  status: { type: String, required: true, enum: ["active", "archived"], default: "active" },
  archivedAt: { type: Date, default: null },
  archivedBy: { type: "ObjectId", ref: "User", default: null },
  archiveReason: { type: String, default: null, maxlength: 500 },
} as const;


export const actorFields = {
  createdBy: { type: "ObjectId", ref: "User", default: null },
  updatedBy: { type: "ObjectId", ref: "User", default: null },
} as const;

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

export interface TimestampFields {
  createdAt: Date;
  updatedAt: Date;
}

export interface VersionFields {
  version: number;
}

export type { Types };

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
