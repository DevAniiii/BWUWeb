import { z } from "zod";

import {
  assessmentTypeSchema,
  policyScopeSchema,
  recordStatusSchema,
} from "./common/enums.js";
import { objectIdSchema, instantSchema } from "./common/primitives.js";
import { namedRefOptionalSchema } from "./common/dto.js";
import { rolePermissionMatrixSchema } from "./common/permissions.js";

/**
 * Institutional configuration.
 *
 * Attendance requirements and internal-assessment arithmetic differ between
 * universities — sometimes between programmes inside one university. Hard-coding
 * either would make the product wrong for the second customer, so both are
 * expressed as data with an explicit scope and a documented resolution order.
 */

// ————————————————————————————— Attendance policy —————————————————————————————

/**
 * The attendance rule set. Defaults reproduce the most common Indian university
 * regulation (75% of conducted classes, late marked as attended, excused absence
 * not counted against the student) but every element is configurable.
 */
export const attendancePolicySchema = z.object({
  /** Minimum attendance percentage required to remain eligible. Default 75%. */
  minimumAttendancePercentage: z.number().min(0).max(100).default(75),
  /**
   * Whether a `late` mark is credited as attendance for percentage purposes.
   * Either way it is stored and reported separately, so switching this does not
   * lose information.
   */
  lateCountsAsPresent: z.boolean().default(true),
  /**
   * Whether an `excused` absence is removed from the denominator. When true an
   * approved absence neither helps nor harms the student; when false it counts
   * as a conducted class that was not attended.
   */
  excusedExcludedFromConducted: z.boolean().default(true),
  /**
   * Hours after a session is submitted during which faculty may correct it
   * directly. Beyond the window a correction request is required.
   */
  correctionWindowHours: z.number().int().min(0).max(24 * 30).default(72),
  /** Whether sessions lock automatically once the correction window lapses. */
  lockAfterCorrectionWindow: z.boolean().default(true),
  /**
   * Sessions whose roster is still a draft are excluded from published student
   * percentages. This is not configurable: showing students a percentage derived
   * from unsubmitted faculty input would be misleading.
   */
  draftSessionsAffectStudents: z.literal(false).default(false),
  /** Emit a shortage notification when attendance first drops below the minimum. */
  notifyOnShortage: z.boolean().default(true),
  /** Warn students approaching the threshold, in percentage points above it. */
  shortageWarningMarginPercent: z.number().min(0).max(25).default(5),
});
export type AttendancePolicy = z.infer<typeof attendancePolicySchema>;

export const DEFAULT_ATTENDANCE_POLICY: AttendancePolicy = attendancePolicySchema.parse({});

/** A policy row: the rule set plus the scope it applies to. */
export const attendancePolicyRecordSchema = z
  .object({
    id: objectIdSchema,
    name: z.string(),
    scope: policyScopeSchema,
    /** Null for institution scope; required otherwise and validated server-side. */
    scopeRefId: objectIdSchema.nullable(),
    scopeLabel: namedRefOptionalSchema,
    policy: attendancePolicySchema,
    status: recordStatusSchema,
    updatedAt: instantSchema,
  })
  .superRefine((value, ctx) => {
    if (value.scope !== "institution" && !value.scopeRefId) {
      ctx.addIssue({
        code: "custom",
        path: ["scopeRefId"],
        message: "A programme or course offering is required for this scope",
      });
    }
    if (value.scope === "institution" && value.scopeRefId) {
      ctx.addIssue({
        code: "custom",
        path: ["scopeRefId"],
        message: "Institution-wide policies must not reference a specific record",
      });
    }
  });
export type AttendancePolicyRecordDto = z.infer<typeof attendancePolicyRecordSchema>;

export const upsertAttendancePolicyRequestSchema = z
  .object({
    name: z.string().trim().min(3).max(120),
    scope: policyScopeSchema,
    scopeRefId: objectIdSchema.nullable().default(null),
    policy: attendancePolicySchema,
  })
  .superRefine((value, ctx) => {
    if (value.scope !== "institution" && !value.scopeRefId) {
      ctx.addIssue({ code: "custom", path: ["scopeRefId"], message: "Select a scope record" });
    }
  });
export type UpsertAttendancePolicyRequest = z.infer<typeof upsertAttendancePolicyRequestSchema>;

// ————————————————————————————— Internal assessment scheme —————————————————————————————

/**
 * Weighting for one assessment component (CT-1, CT-2 or the assignment set).
 *
 * `requiredCount` is how many assessments of this type are expected across the
 * term; `bestOfCount` implements the widespread "best N of M" rule. When
 * `bestOfCount` is null, every graded assessment of the type contributes.
 */
export const assessmentComponentSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .regex(/^[a-z0-9_]+$/, "Use lowercase letters, digits and underscores"),
    type: assessmentTypeSchema,
    label: z.string().trim().min(1).max(60),
    /** Share of the internal total, in percentage points (e.g. 15 for CT-1). */
    weightagePercent: z.number().min(0).max(100),
    /** Default maximum marks used when creating an assessment of this component. */
    defaultMaxMarks: z.number().positive().max(1000),
    /** How many assessments of this type the term expects. */
    requiredCount: z.number().int().min(1).max(50).default(1),
    /** When set, only the highest-scoring N assessments of this type count. */
    bestOfCount: z.number().int().min(1).max(50).nullable().default(null),
    /**
     * How to treat `absent` / `not_submitted` results in this component.
     * `zero` awards no marks for them; `exclude` removes them from the component
     * entirely and flags the component as incomplete.
     */
    missingTreatment: z.enum(["zero", "exclude"]).default("zero"),
    /** Whether the component must be complete before an internal total is shown. */
    requireComplete: z.boolean().default(false),
  })
  .refine(
    (value) => value.bestOfCount === null || value.bestOfCount <= value.requiredCount,
    { message: "“Best of” cannot exceed the number of assessments required", path: ["bestOfCount"] },
  );
export type AssessmentComponent = z.infer<typeof assessmentComponentSchema>;

export const assessmentSchemeSchema = z
  .object({
    components: z.array(assessmentComponentSchema).min(1).max(12),
    /** Rounding applied to the final internal total. */
    rounding: z.enum(["none", "half_up", "floor"]).default("half_up"),
    roundingPrecision: z.number().int().min(0).max(2).default(2),
    /** Whether component results must all be published before a total is shown. */
    requireAllComponentsPublished: z.boolean().default(false),
  })
  .superRefine((value, ctx) => {
    const keys = new Set<string>();
    for (const [index, component] of value.components.entries()) {
      if (keys.has(component.key)) {
        ctx.addIssue({
          code: "custom",
          path: ["components", index, "key"],
          message: "Component keys must be unique",
        });
      }
      keys.add(component.key);
    }
    const total = value.components.reduce((sum, c) => sum + c.weightagePercent, 0);
    if (total > 100.0001) {
      ctx.addIssue({
        code: "custom",
        path: ["components"],
        message: `Component weightage totals ${total}%, which exceeds 100%`,
      });
    }
  });
export type AssessmentScheme = z.infer<typeof assessmentSchemeSchema>;

/**
 * The default scheme shipped with the product: CT-1 (15), CT-2 (15) and best two
 * of three assignments (20) — an internal total out of 50, which is the most
 * common structure. Institutions override it per programme or per offering.
 */
export const DEFAULT_ASSESSMENT_SCHEME: AssessmentScheme = assessmentSchemeSchema.parse({
  components: [
    {
      key: "ct1",
      type: "ct1",
      label: "Class Test 1",
      weightagePercent: 15,
      defaultMaxMarks: 20,
      requiredCount: 1,
      missingTreatment: "zero",
    },
    {
      key: "ct2",
      type: "ct2",
      label: "Class Test 2",
      weightagePercent: 15,
      defaultMaxMarks: 20,
      requiredCount: 1,
      missingTreatment: "zero",
    },
    {
      key: "assignments",
      type: "assignment",
      label: "Assignments",
      weightagePercent: 20,
      defaultMaxMarks: 10,
      requiredCount: 3,
      bestOfCount: 2,
      missingTreatment: "zero",
    },
  ],
});

export const assessmentSchemeRecordSchema = z.object({
  id: objectIdSchema,
  name: z.string(),
  scope: policyScopeSchema,
  scopeRefId: objectIdSchema.nullable(),
  scopeLabel: namedRefOptionalSchema,
  scheme: assessmentSchemeSchema,
  status: recordStatusSchema,
  updatedAt: instantSchema,
});
export type AssessmentSchemeRecordDto = z.infer<typeof assessmentSchemeRecordSchema>;

export const upsertAssessmentSchemeRequestSchema = z.object({
  name: z.string().trim().min(3).max(120),
  scope: policyScopeSchema,
  scopeRefId: objectIdSchema.nullable().default(null),
  scheme: assessmentSchemeSchema,
});
export type UpsertAssessmentSchemeRequest = z.infer<typeof upsertAssessmentSchemeRequestSchema>;

// ————————————————————————————— Institution settings —————————————————————————————

export const institutionProfileSchema = z.object({
  name: z.string().trim().min(3).max(160),
  shortName: z.string().trim().min(2).max(40),
  /** IANA zone. Every calendar-day operation is interpreted in this zone. */
  timezone: z.string().trim().min(3).max(64),
  locale: z.string().trim().min(2).max(16),
  academicCalendarStartMonth: z.number().int().min(1).max(12),
  contactEmail: z.string().trim().max(254).nullable().default(null),
});
export type InstitutionProfile = z.infer<typeof institutionProfileSchema>;

export const sessionSecuritySchema = z.object({
  /** Idle timeout: a session with no requests for this long is discarded. */
  idleTimeoutMinutes: z.number().int().min(5).max(24 * 60).default(60),
  /** Absolute lifetime regardless of activity. */
  absoluteTimeoutHours: z.number().int().min(1).max(24 * 30).default(12),
  /** Sessions issued with "remember me". */
  rememberMeTimeoutDays: z.number().int().min(1).max(90).default(14),
  /** Consecutive failed sign-ins before the account locks. */
  maxFailedLoginAttempts: z.number().int().min(3).max(50).default(8),
  /** How long the lock lasts. */
  lockoutMinutes: z.number().int().min(1).max(24 * 60).default(15),
  /** Force re-authentication after a privilege change. */
  rotateSessionOnPrivilegeChange: z.boolean().default(true),
});
export type SessionSecurity = z.infer<typeof sessionSecuritySchema>;

export const DEFAULT_SESSION_SECURITY: SessionSecurity = sessionSecuritySchema.parse({});

/** Data-retention windows. Audit logs and academic records have different needs. */
export const retentionSchema = z.object({
  /** Audit entries older than this are eligible for archival. 0 disables purge. */
  auditLogRetentionDays: z.number().int().min(0).max(3650).default(1825),
  /** Completed/failed background job records. */
  jobRetentionDays: z.number().int().min(1).max(365).default(30),
  /** Read notifications. */
  notificationRetentionDays: z.number().int().min(7).max(730).default(180),
  /** Idempotency records are short-lived by design. */
  idempotencyRetentionHours: z.number().int().min(1).max(168).default(24),
});
export type RetentionSettings = z.infer<typeof retentionSchema>;

/**
 * Attendance reminder policy.
 *
 * ## The coupling between `graceMinutes` and `firstReminderMinutes`
 *
 * A class becomes overdue only once its grace period expires, and a reminder is only issued
 * for an overdue class. If the grace period were longer than the first reminder threshold,
 * the first reminder could never fire. The schema therefore refuses that combination rather
 * than allowing a configuration that silently does nothing.
 */
/**
 * The unrefined field shape.
 *
 * Kept separate because `updateInstitutionalSettingsRequestSchema` needs a `.partial()` of
 * these fields, and Zod refuses `.partial()` on a schema carrying refinements. Splitting the
 * shape is the supported way to have both a strict full-object schema and a patch schema
 * without duplicating the field list.
 */
const attendanceReminderFieldsSchema = z.object({
  /** Minutes after the scheduled class end before the register is overdue. */
  graceMinutes: z.number().int().min(0).max(720).default(15),
  /** Minutes after the end for the first reminder. Must be at least the grace period. */
  firstReminderMinutes: z.number().int().min(0).max(720).default(15),
  /** Minutes after the end for the second reminder, when the register is still outstanding. */
  secondReminderMinutes: z.number().int().min(1).max(2880).default(120),
  /** Local time of the daily digest of everything still pending. */
  dailySummaryTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour time such as 18:00")
    .default("18:00"),
  /** Whether the reminder system runs at all. */
  enabled: z.boolean().default(true),
  /** How far ahead class occurrences are generated, in days. */
  occurrenceHorizonDays: z.number().int().min(1).max(120).default(28),
});

export const attendanceReminderSettingsSchema = attendanceReminderFieldsSchema
  .refine((value) => value.firstReminderMinutes >= value.graceMinutes, {
    message: "The first reminder cannot precede the end of the grace period",
    path: ["firstReminderMinutes"],
  })
  .refine((value) => value.secondReminderMinutes > value.firstReminderMinutes, {
    message: "The second reminder must come after the first",
    path: ["secondReminderMinutes"],
  });
/** Patch form: the same fields, all optional, used by the update endpoint. */
export const attendanceReminderPatchSchema = attendanceReminderFieldsSchema.partial();
export type AttendanceReminderSettings = z.infer<typeof attendanceReminderSettingsSchema>;

export const institutionalSettingsSchema = z.object({
  institution: institutionProfileSchema,
  security: sessionSecuritySchema,
  retention: retentionSchema,
  permissions: rolePermissionMatrixSchema,
  /** Reminder copy shown to students whose attendance is below the requirement. */
  attendanceShortageMessage: z.string().trim().max(500),
  /** Policy for chasing faculty who have not submitted a register. */
  reminders: attendanceReminderSettingsSchema,
  updatedAt: instantSchema,
});
export type InstitutionalSettingsDto = z.infer<typeof institutionalSettingsSchema>;

export const updateInstitutionalSettingsRequestSchema = z
  .object({
    institution: institutionProfileSchema.partial().optional(),
    security: sessionSecuritySchema.partial().optional(),
    retention: retentionSchema.partial().optional(),
    permissions: rolePermissionMatrixSchema.optional(),
    attendanceShortageMessage: z.string().trim().max(500).optional(),
    reminders: attendanceReminderPatchSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No changes supplied" });
export type UpdateInstitutionalSettingsRequest = z.infer<
  typeof updateInstitutionalSettingsRequestSchema
>;

export const updateRolePermissionsRequestSchema = z.object({
  role: z.enum(["student", "faculty", "admin"]),
  permissions: z.array(z.string()).max(200),
  reason: z.string().trim().min(3).max(300),
});
export type UpdateRolePermissionsRequest = z.infer<typeof updateRolePermissionsRequestSchema>;

/**
 * Effective policy returned to the client alongside attendance data so the UI can
 * explain *why* a student is short (the requirement that applied) without
 * re-implementing policy resolution.
 */
export const effectivePolicySchema = z.object({
  attendance: attendancePolicySchema,
  assessmentScheme: assessmentSchemeSchema,
  /** Which scope each policy was resolved from, for transparency in the UI. */
  attendanceSource: policyScopeSchema,
  assessmentSchemeSource: policyScopeSchema,
});
export type EffectivePolicy = z.infer<typeof effectivePolicySchema>;
