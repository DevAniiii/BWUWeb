import {
  DEFAULT_ASSESSMENT_SCHEME,
  DEFAULT_ATTENDANCE_POLICY,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  attendancePolicySchema,
  assessmentSchemeSchema,
  isPermission,
  retentionSchema,
  sessionSecuritySchema,
  type AssessmentScheme,
  type AttendancePolicy,
  type EffectivePolicy,
  type InstitutionalSettingsDto,
  type PolicyScope,
  type UserRole,
  attendanceReminderSettingsSchema,
} from "@ams/contracts";
import { Types, type QueryFilter } from "mongoose";

import type { InvalidationPlan } from "../../infra/cache/domains.js";
import { requireIso } from "../../infra/serialisation.js";
import { referentialIntegrity } from "../../infra/errors/app-error.js";
import {
  AssessmentSchemeModel,
  AttendancePolicyModel,
  InstitutionalSettingsModel,
  buildDefaultInstitutionalSettings,
} from "./settings.model.js";
import type {
  AttendancePolicyRowFields,
  AttendanceReminderFields,
  AssessmentSchemeRowFields,
  InstitutionProfileFields,
  RetentionFields,
  SessionSecurityFields,
  SettingsPermissionFields,
} from "./settings.model.js";


export interface PolicyResolutionRequest {
  readonly courseOfferingId?: string | null;
  readonly programmeId?: string | null;
}

export interface EffectivePolicyWithSource extends EffectivePolicy {
  readonly institutionTimezone: string;
  readonly shortageMessage: string;
}

export interface SettingsService {
  get(): Promise<InstitutionalSettingsDto>;
  update(patch: Record<string, unknown>, actorUserId: string | null): Promise<InstitutionalSettingsDto>;
  ensureExists(institutionName: string): Promise<InstitutionalSettingsDto>;

  resolveAttendancePolicy(request: PolicyResolutionRequest): Promise<{
    policy: AttendancePolicy;
    source: PolicyScope;
    policyId: string | null;
  }>;
  resolveAssessmentScheme(request: PolicyResolutionRequest): Promise<{
    scheme: AssessmentScheme;
    source: PolicyScope;
    schemeId: string | null;
    schemeName: string;
  }>;
  resolveEffectivePolicy(request: PolicyResolutionRequest): Promise<EffectivePolicyWithSource>;

  rolePermissions(role: UserRole): Promise<readonly string[]>;
  updateRolePermissions(role: UserRole, permissions: readonly string[], actorUserId: string): Promise<void>;

  listAttendancePolicies(): Promise<unknown[]>;
  upsertAttendancePolicy(input: Record<string, unknown>, actorUserId: string): Promise<unknown>;
  archiveAttendancePolicy(id: string, actorUserId: string, reason: string): Promise<void>;

  listAssessmentSchemes(): Promise<unknown[]>;
  upsertAssessmentScheme(input: Record<string, unknown>, actorUserId: string): Promise<unknown>;
  archiveAssessmentScheme(id: string, actorUserId: string, reason: string): Promise<void>;

  invalidateLocalCache(): void;
}

export interface SettingsServiceDeps {
  readonly invalidate: (plan: InvalidationPlan) => void;
}

export function createSettingsService(deps: SettingsServiceDeps): SettingsService {
  const MEMO_TTL_MS = 5_000;
  let memo: { value: InstitutionalSettingsDto; expiresAt: number } | null = null;

  function invalidateLocalCache(): void {
    memo = null;
  }

  async function ensureExists(institutionName: string): Promise<InstitutionalSettingsDto> {
    const existing = await InstitutionalSettingsModel.findOne({ key: "institution" });
    if (existing) return serialiseSettings(existing);
    const created = await InstitutionalSettingsModel.create({
      ...buildDefaultInstitutionalSettings(institutionName),
      permissions: {
        student: [...DEFAULT_ROLE_PERMISSIONS.student],
        faculty: [...DEFAULT_ROLE_PERMISSIONS.faculty],
        admin: [...PERMISSIONS],
      },
    });
    return serialiseSettings(created);
  }

  async function get(): Promise<InstitutionalSettingsDto> {
    if (memo && memo.expiresAt > Date.now()) return memo.value;
    const document = await InstitutionalSettingsModel.findOne({ key: "institution" });
    if (!document) {
      const created = await ensureExists("University");
      memo = { value: created, expiresAt: Date.now() + MEMO_TTL_MS };
      return created;
    }
    const value = serialiseSettings(document);
    memo = { value, expiresAt: Date.now() + MEMO_TTL_MS };
    return value;
  }

  async function update(
    patch: Record<string, unknown>,
    actorUserId: string | null,
  ): Promise<InstitutionalSettingsDto> {
    const document = await InstitutionalSettingsModel.findOne({ key: "institution" });
    if (!document) throw referentialIntegrity("Institutional settings have not been initialised");

    if (patch["institution"]) {
      Object.assign(document.institution, patch["institution"]);
    }
    if (patch["security"]) {
      Object.assign(document.security, patch["security"]);
    }
    if (patch["retention"]) {
      Object.assign(document.retention, patch["retention"]);
    }
    if (patch["permissions"]) {
      Object.assign(document.permissions, patch["permissions"]);
    }
    if (typeof patch["attendanceShortageMessage"] === "string") {
      document.attendanceShortageMessage = patch["attendanceShortageMessage"];
    }
    document.updatedBy = actorUserId ? new Types.ObjectId(actorUserId) : null;
    document.revision += 1;

    sessionSecuritySchema.parse(toPlain(document.security));
    retentionSchema.parse(toPlain(document.retention));

    await document.save();
    invalidateLocalCache();
    deps.invalidate({ groups: ["settings"] });
    return serialiseSettings(document);
  }

  async function resolveAttendancePolicy(request: PolicyResolutionRequest) {
    const candidates: Array<{ scope: PolicyScope; ref: string | null }> = [
      { scope: "course_offering", ref: request.courseOfferingId ?? null },
      { scope: "programme", ref: request.programmeId ?? null },
      { scope: "institution", ref: null },
    ];

    for (const candidate of candidates) {
      if (candidate.scope !== "institution" && !candidate.ref) continue;
      const query: QueryFilter<AttendancePolicyRowFields> =
        candidate.scope === "institution"
          ? { scope: "institution", status: "active" }
          : {
              scope: candidate.scope,
              scopeRefId: new Types.ObjectId(candidate.ref as string),
              status: "active",
            };
      const row = await AttendancePolicyModel.findOne(query).lean();
      if (row) {
        const policy = attendancePolicySchema.parse(row.policy);
        return { policy, source: candidate.scope, policyId: String(row._id) };
      }
    }

    return {
      policy: DEFAULT_ATTENDANCE_POLICY,
      source: "institution" as PolicyScope,
      policyId: null,
    };
  }

  async function resolveAssessmentScheme(request: PolicyResolutionRequest) {
    const candidates: Array<{ scope: PolicyScope; ref: string | null }> = [
      { scope: "course_offering", ref: request.courseOfferingId ?? null },
      { scope: "programme", ref: request.programmeId ?? null },
      { scope: "institution", ref: null },
    ];

    for (const candidate of candidates) {
      if (candidate.scope !== "institution" && !candidate.ref) continue;
      const query: QueryFilter<AssessmentSchemeRowFields> =
        candidate.scope === "institution"
          ? { scope: "institution", status: "active" }
          : {
              scope: candidate.scope,
              scopeRefId: new Types.ObjectId(candidate.ref as string),
              status: "active",
            };
      const row = await AssessmentSchemeModel.findOne(query).lean();
      if (row) {
        return {
          scheme: assessmentSchemeSchema.parse(row.scheme),
          source: candidate.scope,
          schemeId: String(row._id),
          schemeName: String(row.name),
        };
      }
    }

    return {
      scheme: DEFAULT_ASSESSMENT_SCHEME,
      source: "institution" as PolicyScope,
      schemeId: null,
      schemeName: "Institution default",
    };
  }

  async function resolveEffectivePolicy(request: PolicyResolutionRequest): Promise<EffectivePolicyWithSource> {
    const [settings, attendance, assessment] = await Promise.all([
      get(),
      resolveAttendancePolicy(request),
      resolveAssessmentScheme(request),
    ]);
    return {
      attendance: attendance.policy,
      assessmentScheme: assessment.scheme,
      attendanceSource: attendance.source,
      assessmentSchemeSource: assessment.source,
      institutionTimezone: settings.institution.timezone,
      shortageMessage: settings.attendanceShortageMessage,
    };
  }

  async function rolePermissions(role: UserRole): Promise<readonly string[]> {
    const settings = await get();
    const configured = settings.permissions[role];
    if (configured.length > 0) return configured.filter(isPermission);
    return DEFAULT_ROLE_PERMISSIONS[role];
  }

  async function updateRolePermissions(
    role: UserRole,
    permissions: readonly string[],
    actorUserId: string,
  ): Promise<void> {
    const filtered = permissions.filter(isPermission);
    const document = await InstitutionalSettingsModel.findOne({ key: "institution" });
    if (!document) throw referentialIntegrity("Institutional settings have not been initialised");
    (document.permissions as unknown as Record<string, string[]>)[role] = [...filtered];
    document.updatedBy = actorUserId ? new Types.ObjectId(actorUserId) : null;
    document.revision += 1;
    await document.save();
    invalidateLocalCache();
    deps.invalidate({ groups: ["settings", "dashboards", "users"] });
  }

  return {
    get,
    update,
    ensureExists,
    resolveAttendancePolicy,
    resolveAssessmentScheme,
    resolveEffectivePolicy,
    rolePermissions,
    updateRolePermissions,
    invalidateLocalCache,

    async listAttendancePolicies() {
      return AttendancePolicyModel.find().sort({ scope: 1, name: 1 }).lean();
    },
    async upsertAttendancePolicy(input, actorUserId) {
      const scope = input["scope"] as PolicyScope;
      const scopeRefId = scope === "institution" ? null : new Types.ObjectId(String(input["scopeRefId"]));
      const policy = attendancePolicySchema.parse(input["policy"]);
      const updated = await AttendancePolicyModel.findOneAndUpdate(
        { scope, scopeRefId },
        {
          $set: {
            name: String(input["name"]),
            scope,
            scopeRefId,
            policy,
            status: "active",
            updatedBy: actorUserId,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      ).lean();
      deps.invalidate({ groups: ["settings", "attendance", "dashboards"] });
      return updated;
    },
    async archiveAttendancePolicy(id, actorUserId, reason) {
      await AttendancePolicyModel.updateOne(
        { _id: new Types.ObjectId(id) },
        { $set: { status: "archived", archivedAt: new Date(), archivedBy: actorUserId, archiveReason: reason } },
      );
      deps.invalidate({ groups: ["settings", "attendance", "dashboards"] });
    },

    async listAssessmentSchemes() {
      return AssessmentSchemeModel.find().sort({ scope: 1, name: 1 }).lean();
    },
    async upsertAssessmentScheme(input, actorUserId) {
      const scope = input["scope"] as PolicyScope;
      const scopeRefId = scope === "institution" ? null : new Types.ObjectId(String(input["scopeRefId"]));
      const scheme = assessmentSchemeSchema.parse(input["scheme"]);
      const updated = await AssessmentSchemeModel.findOneAndUpdate(
        { scope, scopeRefId },
        {
          $set: {
            name: String(input["name"]),
            scope,
            scopeRefId,
            scheme,
            status: "active",
            updatedBy: actorUserId,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      ).lean();
      deps.invalidate({ groups: ["settings", "assessments", "dashboards"] });
      return updated;
    },
    async archiveAssessmentScheme(id, actorUserId, reason) {
      await AssessmentSchemeModel.updateOne(
        { _id: new Types.ObjectId(id) },
        { $set: { status: "archived", archivedAt: new Date(), archivedBy: actorUserId, archiveReason: reason } },
      );
      deps.invalidate({ groups: ["settings", "assessments", "dashboards"] });
    },
  };
}

export function serialiseSettings(document: {
  institution: InstitutionProfileFields;
  security: SessionSecurityFields;
  retention: RetentionFields;
  permissions: SettingsPermissionFields;
  attendanceShortageMessage: string;
  reminders?: AttendanceReminderFields | undefined;
  updatedAt: Date;
}): InstitutionalSettingsDto {
  return {
    institution: toPlain(document.institution) as InstitutionalSettingsDto["institution"],
    security: sessionSecuritySchema.parse(toPlain(document.security)),
    retention: retentionSchema.parse(toPlain(document.retention)),
    permissions: toPlain(document.permissions) as InstitutionalSettingsDto["permissions"],
    attendanceShortageMessage: document.attendanceShortageMessage,
    reminders: attendanceReminderSettingsSchema.parse(toPlain(document.reminders)),
    updatedAt: requireIso(document.updatedAt),
  };
}

function toPlain(value: unknown): Record<string, unknown> {
  if (value === null || value === undefined) return {};
  const candidate = value as { toObject?: () => Record<string, unknown> };
  const plain = typeof candidate.toObject === "function" ? candidate.toObject() : (value as Record<string, unknown>);
  const { _id: _ignored, ...rest } = plain;
  return rest;
}

export type { EffectivePolicy };
