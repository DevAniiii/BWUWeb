import { Schema, model, type HydratedDocument, type InferSchemaType, type Types } from "mongoose";

import {
  DEFAULT_ASSESSMENT_SCHEME,
  attendancePolicySchema,
  assessmentSchemeSchema,
  retentionSchema,
  sessionSecuritySchema,
  type AssessmentScheme,
  type AttendancePolicy,
  type PolicyScope,
} from "@ams/contracts";

import {
  COLLECTIONS,
  actorFields,
  archiveFields,
  baseSchemaOptions,
} from "../../infra/db/schema-conventions.js";

/**
 * Policy collections.
 *
 * Attendance requirements and internal-assessment arithmetic are data, not code.
 * Each row carries a `scope` plus an optional reference, and resolution walks from
 * the most specific scope to the least:
 *
 *     course offering  →  programme  →  institution
 *
 * That ordering is what lets one course run a laboratory-style 60 % requirement
 * while the rest of the university uses 75 %, without duplicating configuration on
 * every other offering. Exactly one row may exist per `(scope, scopeRefId)`, which
 * the unique indexes below enforce — a duplicate policy row would make the resolved
 * requirement depend on document order.
 *
 * The explicit field interfaces below exist because Mongoose cannot infer a schema
 * whose nested fields are themselves subdocuments; without them every property
 * access on a loaded document degrades to `unknown` and the compiler stops being
 * able to help.
 */

// ————————————————————————————— Attendance policy —————————————————————————————

export interface AttendancePolicyFields {
  minimumAttendancePercentage: number;
  lateCountsAsPresent: boolean;
  excusedExcludedFromConducted: boolean;
  correctionWindowHours: number;
  lockAfterCorrectionWindow: boolean;
  /** Typed as the literal `false`: draft rosters must never reach a student figure. */
  draftSessionsAffectStudents: boolean;
  notifyOnShortage: boolean;
  shortageWarningMarginPercent: number;
}

const attendancePolicyFieldsSchema = new Schema<AttendancePolicyFields>(
  {
    minimumAttendancePercentage: { type: Number, required: true, default: 75, min: 0, max: 100 },
    lateCountsAsPresent: { type: Boolean, required: true, default: true },
    excusedExcludedFromConducted: { type: Boolean, required: true, default: true },
    correctionWindowHours: { type: Number, required: true, default: 72, min: 0, max: 720 },
    lockAfterCorrectionWindow: { type: Boolean, required: true, default: true },
    draftSessionsAffectStudents: {
      type: Boolean,
      required: true,
      default: false,
      // Not a configurable knob: draft rosters must never reach a student figure.
      validate: {
        validator: (value: boolean) => value === false,
        message: "Draft attendance sessions must never affect student figures",
      },
    },
    notifyOnShortage: { type: Boolean, required: true, default: true },
    shortageWarningMarginPercent: { type: Number, required: true, default: 5, min: 0, max: 25 },
  },
  { _id: false, versionKey: false, strict: "throw" },
);

export interface AttendancePolicyRowFields {
  name: string;
  scope: PolicyScope;
  scopeRefId: Types.ObjectId | null;
  policy: AttendancePolicyFields;
  status: "active" | "archived";
  archivedAt: Date | null;
  archivedBy: Types.ObjectId | null;
  archiveReason: string | null;
  createdBy: Types.ObjectId | null;
  updatedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const attendancePolicyRowSchema = new Schema<AttendancePolicyRowFields>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    scope: {
      type: String,
      required: true,
      enum: ["institution", "programme", "course_offering"],
      default: "institution",
    },
    scopeRefId: { type: Schema.Types.ObjectId, default: null },
    policy: { type: attendancePolicyFieldsSchema, required: true },
    ...archiveFields,
    ...actorFields,
  },
  baseSchemaOptions,
);

attendancePolicyRowSchema.index({ scope: 1, scopeRefId: 1 }, { unique: true, name: "uniq_scope_ref" });
attendancePolicyRowSchema.index({ status: 1, scope: 1 }, { name: "status_scope" });

export type AttendancePolicyDocument = HydratedDocument<AttendancePolicyRowFields>;

export const AttendancePolicyModel = model<AttendancePolicyRowFields>(
  "AttendancePolicy",
  attendancePolicyRowSchema,
  COLLECTIONS.attendancePolicies,
);

// ————————————————————————————— Assessment scheme —————————————————————————————

export interface AssessmentComponentFields {
  key: string;
  type: "ct1" | "ct2" | "assignment";
  label: string;
  weightagePercent: number;
  defaultMaxMarks: number;
  requiredCount: number;
  bestOfCount: number | null;
  missingTreatment: "zero" | "exclude";
  requireComplete: boolean;
}

const assessmentComponentFieldsSchema = new Schema<AssessmentComponentFields>(
  {
    key: { type: String, required: true, trim: true, maxlength: 40 },
    type: { type: String, required: true, enum: ["ct1", "ct2", "assignment"] },
    label: { type: String, required: true, trim: true, maxlength: 60 },
    weightagePercent: { type: Number, required: true, min: 0, max: 100 },
    defaultMaxMarks: { type: Number, required: true, min: 0.01, max: 1000 },
    requiredCount: { type: Number, required: true, min: 1, max: 50, default: 1 },
    bestOfCount: { type: Number, default: null, min: 1, max: 50 },
    missingTreatment: { type: String, required: true, enum: ["zero", "exclude"], default: "zero" },
    requireComplete: { type: Boolean, required: true, default: false },
  },
  { _id: false, versionKey: false, strict: "throw" },
);

export interface AssessmentSchemeFields {
  components: AssessmentComponentFields[];
  rounding: "none" | "half_up" | "floor";
  roundingPrecision: number;
  requireAllComponentsPublished: boolean;
}

const assessmentSchemeFieldsSchema = new Schema<AssessmentSchemeFields>(
  {
    components: {
      type: [assessmentComponentFieldsSchema],
      required: true,
      validate: {
        validator: (value: unknown[]) => Array.isArray(value) && value.length > 0,
        message: "A scheme needs at least one component",
      },
    },
    rounding: { type: String, required: true, enum: ["none", "half_up", "floor"], default: "half_up" },
    roundingPrecision: { type: Number, required: true, min: 0, max: 2, default: 2 },
    requireAllComponentsPublished: { type: Boolean, required: true, default: false },
  },
  { _id: false, versionKey: false, strict: "throw" },
);

export interface AssessmentSchemeRowFields {
  name: string;
  scope: PolicyScope;
  scopeRefId: Types.ObjectId | null;
  scheme: AssessmentSchemeFields;
  status: "active" | "archived";
  archivedAt: Date | null;
  archivedBy: Types.ObjectId | null;
  archiveReason: string | null;
  createdBy: Types.ObjectId | null;
  updatedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const assessmentSchemeRowSchema = new Schema<AssessmentSchemeRowFields>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    scope: {
      type: String,
      required: true,
      enum: ["institution", "programme", "course_offering"],
      default: "institution",
    },
    scopeRefId: { type: Schema.Types.ObjectId, default: null },
    scheme: { type: assessmentSchemeFieldsSchema, required: true },
    ...archiveFields,
    ...actorFields,
  },
  baseSchemaOptions,
);

assessmentSchemeRowSchema.index({ scope: 1, scopeRefId: 1 }, { unique: true, name: "uniq_scope_ref" });

export type AssessmentSchemeDocument = HydratedDocument<AssessmentSchemeRowFields>;

export const AssessmentSchemeModel = model<AssessmentSchemeRowFields>(
  "AssessmentScheme",
  assessmentSchemeRowSchema,
  COLLECTIONS.assessmentSchemes,
);

// ————————————————————————————— Institutional settings —————————————————————————————

export interface InstitutionProfileFields {
  name: string;
  shortName: string;
  timezone: string;
  locale: string;
  academicCalendarStartMonth: number;
  contactEmail: string | null;
}

export interface SessionSecurityFields {
  idleTimeoutMinutes: number;
  absoluteTimeoutHours: number;
  rememberMeTimeoutDays: number;
  maxFailedLoginAttempts: number;
  lockoutMinutes: number;
  rotateSessionOnPrivilegeChange: boolean;
}

export interface RetentionFields {
  auditLogRetentionDays: number;
  jobRetentionDays: number;
  notificationRetentionDays: number;
  idempotencyRetentionHours: number;
}

export interface SettingsPermissionFields {
  student: string[];
  faculty: string[];
  admin: string[];
}

/**
 * Attendance reminder policy.
 *
 * Mirrors `attendanceReminderSettingsSchema` in the contracts package, which is the
 * authority. Declared here so Mongoose can type the subdocument; the values are validated
 * by Zod on every write, so the schema does not repeat the cross-field rules.
 */
export interface AttendanceReminderFields {
  graceMinutes: number;
  firstReminderMinutes: number;
  secondReminderMinutes: number;
  dailySummaryTime: string;
  enabled: boolean;
  occurrenceHorizonDays: number;
}

const attendanceReminderFieldsSchema = new Schema<AttendanceReminderFields>(
  {
    graceMinutes: { type: Number, required: true, default: 15, min: 0, max: 720 },
    firstReminderMinutes: { type: Number, required: true, default: 15, min: 0, max: 720 },
    secondReminderMinutes: { type: Number, required: true, default: 120, min: 1, max: 2880 },
    dailySummaryTime: { type: String, required: true, default: "18:00" },
    enabled: { type: Boolean, required: true, default: true },
    occurrenceHorizonDays: { type: Number, required: true, default: 28, min: 1, max: 120 },
  },
  { _id: false },
);

export interface InstitutionalSettingsFields {
  key: string;
  institution: InstitutionProfileFields;
  security: SessionSecurityFields;
  retention: RetentionFields;
  permissions: SettingsPermissionFields;
  attendanceShortageMessage: string;
  reminders: AttendanceReminderFields;
  revision: number;
  createdBy: Types.ObjectId | null;
  updatedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const institutionProfileFieldsSchema = new Schema<InstitutionProfileFields>(
  {
    name: { type: String, required: true, trim: true, maxlength: 160 },
    shortName: { type: String, required: true, trim: true, maxlength: 40 },
    timezone: { type: String, required: true, default: "Asia/Kolkata", maxlength: 64 },
    locale: { type: String, required: true, default: "en-IN", maxlength: 16 },
    academicCalendarStartMonth: { type: Number, required: true, min: 1, max: 12, default: 7 },
    contactEmail: { type: String, default: null, maxlength: 254 },
  },
  { _id: false, versionKey: false, strict: "throw" },
);

const sessionSecurityFieldsSchema = new Schema<SessionSecurityFields>(
  {
    idleTimeoutMinutes: { type: Number, required: true, default: 60, min: 5, max: 1440 },
    absoluteTimeoutHours: { type: Number, required: true, default: 12, min: 1, max: 720 },
    rememberMeTimeoutDays: { type: Number, required: true, default: 14, min: 1, max: 90 },
    maxFailedLoginAttempts: { type: Number, required: true, default: 8, min: 3, max: 50 },
    lockoutMinutes: { type: Number, required: true, default: 15, min: 1, max: 1440 },
    rotateSessionOnPrivilegeChange: { type: Boolean, required: true, default: true },
  },
  { _id: false, versionKey: false, strict: "throw" },
);

const retentionFieldsSchema = new Schema<RetentionFields>(
  {
    auditLogRetentionDays: { type: Number, required: true, default: 1825, min: 0, max: 3650 },
    jobRetentionDays: { type: Number, required: true, default: 30, min: 1, max: 365 },
    notificationRetentionDays: { type: Number, required: true, default: 180, min: 7, max: 730 },
    idempotencyRetentionHours: { type: Number, required: true, default: 24, min: 1, max: 168 },
  },
  { _id: false, versionKey: false, strict: "throw" },
);

const settingsPermissionFieldsSchema = new Schema<SettingsPermissionFields>(
  {
    student: { type: [String], required: true, default: [] },
    faculty: { type: [String], required: true, default: [] },
    admin: { type: [String], required: true, default: [] },
  },
  { _id: false, versionKey: false, strict: "throw" },
);

const institutionalSettingsSchema = new Schema<InstitutionalSettingsFields>(
  {
    key: { type: String, required: true, unique: true, default: "institution", immutable: true },
    institution: { type: institutionProfileFieldsSchema, required: true },
    security: { type: sessionSecurityFieldsSchema, required: true },
    retention: { type: retentionFieldsSchema, required: true },
    permissions: { type: settingsPermissionFieldsSchema, required: true },
    attendanceShortageMessage: {
      type: String,
      required: true,
      default:
        "Your attendance in this subject is below the requirement. Please meet your faculty adviser.",
      maxlength: 500,
    },
    reminders: {
      type: attendanceReminderFieldsSchema,
      required: true,
      default: () => ({
        graceMinutes: 15,
        firstReminderMinutes: 15,
        secondReminderMinutes: 120,
        dailySummaryTime: "18:00",
        enabled: true,
        occurrenceHorizonDays: 28,
      }),
    },
    /** Bumped on every update; lets a client detect that settings changed under it. */
    revision: { type: Number, required: true, default: 1, min: 1 },
    ...actorFields,
  },
  baseSchemaOptions,
);

export type InstitutionalSettingsDocument = HydratedDocument<InstitutionalSettingsFields>;

export const InstitutionalSettingsModel = model<InstitutionalSettingsFields>(
  "InstitutionalSettings",
  institutionalSettingsSchema,
  COLLECTIONS.institutionalSettings,
);

/** Default document values, used by the seeder and by the settings bootstrapper. */
export function buildDefaultInstitutionalSettings(institutionName: string) {
  return {
    key: "institution" as const,
    institution: {
      name: institutionName,
      shortName: institutionName.slice(0, 40),
      timezone: "Asia/Kolkata",
      locale: "en-IN",
      academicCalendarStartMonth: 7,
      contactEmail: null,
    },
    security: sessionSecuritySchema.parse({}),
    retention: retentionSchema.parse({}),
    permissions: { student: [], faculty: [], admin: [] },
    attendanceShortageMessage:
      "Your attendance in this subject is below the requirement. Please meet your faculty adviser.",
    reminders: {
      graceMinutes: 15,
      firstReminderMinutes: 15,
      secondReminderMinutes: 120,
      dailySummaryTime: "18:00",
      enabled: true,
      occurrenceHorizonDays: 28,
    },
    revision: 1,
  };
}

export { attendancePolicySchema, assessmentSchemeSchema, DEFAULT_ASSESSMENT_SCHEME };
export type { AssessmentScheme, AttendancePolicy };
export type { InferSchemaType };
