import { z } from "zod";

import {
  assessmentTypeSchema,
  policyScopeSchema,
  recordStatusSchema,
} from "./common/enums.js";
import { objectIdSchema, instantSchema } from "./common/primitives.js";
import { namedRefOptionalSchema } from "./common/dto.js";
import { rolePermissionMatrixSchema } from "./common/permissions.js";



export const attendancePolicySchema = z.object({
  minimumAttendancePercentage: z.number().min(0).max(100).default(75),
  lateCountsAsPresent: z.boolean().default(true),
  excusedExcludedFromConducted: z.boolean().default(true),
  correctionWindowHours: z.number().int().min(0).max(24 * 30).default(72),
  lockAfterCorrectionWindow: z.boolean().default(true),
  draftSessionsAffectStudents: z.literal(false).default(false),
  notifyOnShortage: z.boolean().default(true),
  shortageWarningMarginPercent: z.number().min(0).max(25).default(5),
});
export type AttendancePolicy = z.infer<typeof attendancePolicySchema>;

export const DEFAULT_ATTENDANCE_POLICY: AttendancePolicy = attendancePolicySchema.parse({});

export const attendancePolicyRecordSchema = z
  .object({
    id: objectIdSchema,
    name: z.string(),
    scope: policyScopeSchema,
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
    weightagePercent: z.number().min(0).max(100),
    defaultMaxMarks: z.number().positive().max(1000),
    requiredCount: z.number().int().min(1).max(50).default(1),
    bestOfCount: z.number().int().min(1).max(50).nullable().default(null),
    missingTreatment: z.enum(["zero", "exclude"]).default("zero"),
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
    rounding: z.enum(["none", "half_up", "floor"]).default("half_up"),
    roundingPrecision: z.number().int().min(0).max(2).default(2),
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


export const institutionProfileSchema = z.object({
  name: z.string().trim().min(3).max(160),
  shortName: z.string().trim().min(2).max(40),
  timezone: z.string().trim().min(3).max(64),
  locale: z.string().trim().min(2).max(16),
  academicCalendarStartMonth: z.number().int().min(1).max(12),
  contactEmail: z.string().trim().max(254).nullable().default(null),
});
export type InstitutionProfile = z.infer<typeof institutionProfileSchema>;

export const sessionSecuritySchema = z.object({
  idleTimeoutMinutes: z.number().int().min(5).max(24 * 60).default(60),
  absoluteTimeoutHours: z.number().int().min(1).max(24 * 30).default(12),
  rememberMeTimeoutDays: z.number().int().min(1).max(90).default(14),
  maxFailedLoginAttempts: z.number().int().min(3).max(50).default(8),
  lockoutMinutes: z.number().int().min(1).max(24 * 60).default(15),
  rotateSessionOnPrivilegeChange: z.boolean().default(true),
});
export type SessionSecurity = z.infer<typeof sessionSecuritySchema>;

export const DEFAULT_SESSION_SECURITY: SessionSecurity = sessionSecuritySchema.parse({});

export const retentionSchema = z.object({
  auditLogRetentionDays: z.number().int().min(0).max(3650).default(1825),
  jobRetentionDays: z.number().int().min(1).max(365).default(30),
  notificationRetentionDays: z.number().int().min(7).max(730).default(180),
  idempotencyRetentionHours: z.number().int().min(1).max(168).default(24),
});
export type RetentionSettings = z.infer<typeof retentionSchema>;

const attendanceReminderFieldsSchema = z.object({
  graceMinutes: z.number().int().min(0).max(720).default(15),
  firstReminderMinutes: z.number().int().min(0).max(720).default(15),
  secondReminderMinutes: z.number().int().min(1).max(2880).default(120),
  dailySummaryTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour time such as 18:00")
    .default("18:00"),
  enabled: z.boolean().default(true),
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
export const attendanceReminderPatchSchema = attendanceReminderFieldsSchema.partial();
export type AttendanceReminderSettings = z.infer<typeof attendanceReminderSettingsSchema>;

export const institutionalSettingsSchema = z.object({
  institution: institutionProfileSchema,
  security: sessionSecuritySchema,
  retention: retentionSchema,
  permissions: rolePermissionMatrixSchema,
  attendanceShortageMessage: z.string().trim().max(500),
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

export const effectivePolicySchema = z.object({
  attendance: attendancePolicySchema,
  assessmentScheme: assessmentSchemeSchema,
  attendanceSource: policyScopeSchema,
  assessmentSchemeSource: policyScopeSchema,
});
export type EffectivePolicy = z.infer<typeof effectivePolicySchema>;
