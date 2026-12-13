import { Router } from "express";

import {
  PERMISSION_CATALOGUE,
  PERMISSION_GROUPS,
  buildPaginationMeta,
  updateInstitutionalSettingsRequestSchema,
  updateRolePermissionsRequestSchema,
  upsertAssessmentSchemeRequestSchema,
  upsertAttendancePolicyRequestSchema,
  type Permission,
  type UpsertAssessmentSchemeRequest,
  type UpsertAttendancePolicyRequest,
} from "@ams/contracts";

import type { Deps } from "../module-deps.js";
import { principalOf } from "../module-deps.js";
import { bodyOf, idParamSchema, validateBody, validateParams } from "../../infra/http/validate.js";
import { sendCreated, sendSuccess } from "../../infra/http/respond.js";
import { diffFields } from "../audit/audit.service.js";
import { requireIso, toId, toNamedRef } from "../../infra/serialisation.js";
import { createSettingsService } from "./settings.service.js";
import {
  AssessmentSchemeModel,
  AttendancePolicyModel,
  type AssessmentSchemeRowFields,
  type AttendancePolicyRowFields,
} from "./settings.model.js";

/**
 * Institutional settings and academic policy.
 *
 * Two separate capabilities are enforced, and the distinction is deliberate:
 *
 *  - `settings:manage` governs day-to-day configuration — institution profile,
 *    session timeouts, retention windows. A registrar holds this.
 *  - `permission:manage` governs who may do what. It is a strictly narrower capability,
 *    because an account that can grant itself a permission has effectively escalated
 *    to root; keeping the two apart means the permission to change permissions can be
 *    held by one or two people while configuration stays with the operations team.
 *
 * Every write records a field-level diff in the audit log. A settings change alters
 * behaviour for every user, so "who changed the attendance requirement, and from what
 * to what" must be answerable.
 */
export function createSettingsRouter(deps: Deps): Router {
  const router = Router();
  const settings = createSettingsService({
    invalidate: (plan) => {
      void deps.cache.invalidate(plan);
    },
  });

  /**
   * Resolves a scope reference to a display label so the administrator sees
   * "B.Tech CSE" rather than an identifier it cannot interpret. One batched lookup per
   * collection, never per row.
   */
  async function resolveScopeLabels(
    rows: ReadonlyArray<{ scope: string; scopeRefId: unknown }>,
  ): Promise<Map<string, { id: string; code: string; name: string }>> {
    const offeringIds = rows
      .filter((row) => row.scope === "course_offering" && row.scopeRefId)
      .map((row) => toId(row.scopeRefId));
    const programmeIds = rows
      .filter((row) => row.scope === "programme" && row.scopeRefId)
      .map((row) => toId(row.scopeRefId));

    const { ProgrammeModel } = await import("../academic/academic.model.js");
    const { CourseOfferingModel } = await import("../courses/course-offering.model.js");

    const [programmes, offerings] = await Promise.all([
      programmeIds.length > 0
        ? ProgrammeModel.find({ _id: { $in: programmeIds } }, { code: 1, name: 1 }).lean()
        : Promise.resolve([]),
      offeringIds.length > 0
        ? CourseOfferingModel.find({ _id: { $in: offeringIds } }, { courseId: 1, sectionId: 1 })
            .populate("courseId", "code title")
            .lean()
        : Promise.resolve([]),
    ]);

    const labels = new Map<string, { id: string; code: string; name: string }>();
    for (const programme of programmes) {
      const ref = toNamedRef(programme);
      if (ref) labels.set(`programme:${ref.id}`, ref);
    }
    for (const offering of offerings) {
      const course = (offering as { courseId?: unknown }).courseId;
      const ref = toNamedRef(course);
      if (ref) labels.set(`course_offering:${toId((offering as { _id: unknown })._id)}`, ref);
    }
    return labels;
  }

  function serialisePolicyRow(
    row: AttendancePolicyRowFields & { _id: unknown },
    labels: Map<string, { id: string; code: string; name: string }>,
  ) {
    const refId = row.scopeRefId ? toId(row.scopeRefId) : null;
    return {
      id: toId(row._id),
      name: row.name,
      scope: row.scope,
      scopeRefId: refId,
      scopeLabel: refId ? (labels.get(`${row.scope}:${refId}`) ?? null) : null,
      policy: row.policy,
      status: row.status,
      updatedAt: requireIso((row as { updatedAt?: Date }).updatedAt),
    };
  }

  function serialiseSchemeRow(
    row: AssessmentSchemeRowFields & { _id: unknown },
    labels: Map<string, { id: string; code: string; name: string }>,
  ) {
    const refId = row.scopeRefId ? toId(row.scopeRefId) : null;
    return {
      id: toId(row._id),
      name: row.name,
      scope: row.scope,
      scopeRefId: refId,
      scopeLabel: refId ? (labels.get(`${row.scope}:${refId}`) ?? null) : null,
      scheme: row.scheme,
      status: row.status,
      updatedAt: requireIso((row as { updatedAt?: Date }).updatedAt),
    };
  }

  // ————————————————————————————— institutional settings —————————————————————————————

  router.get("/settings", deps.authenticate, deps.requirePermission("settings:read"), (request, response, next) => {
    void (async () => {
      try {
        sendSuccess(response, await settings.get());
      } catch (error) {
        next(error);
      }
    })();
  });

  router.patch(
    "/settings",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("settings:manage"),
    validateBody(updateInstitutionalSettingsRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const principal = principalOf(request);
          const patch = bodyOf<Record<string, unknown>>(request);
          const before = await settings.get();
          const updated = await settings.update(patch, principal.userId);

          await deps.audit.record({
            action: "settings.updated",
            resourceType: "InstitutionalSettings",
            resourceId: null,
            resourceLabel: updated.institution.name,
            actor: { userId: principal.userId, role: principal.primaryRole, name: null },
            changes: diffFields(
              before,
              updated,
            ),
            requestId: (request as { requestId?: string }).requestId ?? null,
            ipAddress: request.ip ?? null,
            userAgent: typeof request.headers["user-agent"] === "string" ? request.headers["user-agent"] : null,
          });

          sendSuccess(response, updated);
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  // ————————————————————————————— permissions —————————————————————————————

  /**
   * The permission catalogue, grouped for the administrator's editor.
   *
   * Served rather than duplicated in the client so the labels and groupings cannot
   * drift from the strings the API actually enforces.
   */
  router.get(
    "/settings/permissions/catalogue",
    deps.authenticate,
    deps.requirePermission("permission:manage"),
    (_request, response) => {
      sendSuccess(response, {
        groups: PERMISSION_GROUPS.map((group) => ({
          group,
          permissions: PERMISSION_CATALOGUE.filter((entry) => entry.group === group),
        })),
        total: PERMISSION_CATALOGUE.length,
      });
    },
  );

  router.patch(
    "/settings/permissions",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("permission:manage"),
    validateBody(updateRolePermissionsRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const principal = principalOf(request);
          const input = bodyOf<{ role: "student" | "faculty" | "admin"; permissions: string[]; reason: string }>(
            request,
          );

          const before = await settings.get();
          await settings.updateRolePermissions(input.role, input.permissions, principal.userId);
          const updated = await settings.get();

          await deps.audit.record({
            action: "permissions.role_updated",
            resourceType: "RolePermissions",
            resourceId: null,
            resourceLabel: input.role,
            actor: { userId: principal.userId, role: principal.primaryRole, name: null },
            changes: [
              {
                field: `${input.role}.permissions`,
                before: before.permissions[input.role],
                after: updated.permissions[input.role],
              },
            ],
            reason: input.reason,
            requestId: (request as { requestId?: string }).requestId ?? null,
            ipAddress: request.ip ?? null,
            userAgent: typeof request.headers["user-agent"] === "string" ? request.headers["user-agent"] : null,
          });

          // Accounts holding this role are signed out: a permission change must take
          // effect now, not when each session happens to expire.
          const { UserModel } = await import("../users/user.model.js");
          const affected = await UserModel.find({ roles: input.role }, { _id: 1 }).lean();
          await Promise.all(
            affected.map((user) =>
              UserModel.updateOne({ _id: user._id }, { $inc: { tokenVersion: 1 } }),
            ),
          );

          sendSuccess(response, {
            role: input.role,
            permissions: updated.permissions[input.role],
            sessionsRevoked: affected.length,
          });
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  // ————————————————————————————— attendance policies —————————————————————————————

  router.get(
    "/settings/attendance-policies",
    deps.authenticate,
    deps.requirePermission("settings:read"),
    (_request, response, next) => {
      void (async () => {
        try {
          const rows = await AttendancePolicyModel.find().sort({ scope: 1, name: 1 }).lean();
          const labels = await resolveScopeLabels(rows);
          sendSuccess(
            response,
            rows.map((row) => serialisePolicyRow(row as AttendancePolicyRowFields & { _id: unknown }, labels)),
          );
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.put(
    "/settings/attendance-policies",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("settings:manage"),
    validateBody(upsertAttendancePolicyRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const principal = principalOf(request);
          // Typed from the shared schema rather than as a loose record, so `scope` is
          // the real union and the indexed filter below is checked.
          const input = bodyOf<UpsertAttendancePolicyRequest>(request);
          const existing = await AttendancePolicyModel.findOne({
            scope: input.scope,
            scopeRefId: input.scopeRefId ?? null,
          }).lean();

          const saved = await settings.upsertAttendancePolicy(
            input,
            principal.userId,
          );

          await deps.audit.record({
            action: "settings.updated",
            resourceType: "AttendancePolicy",
            resourceId: toId((saved as { _id: unknown })._id),
            resourceLabel: input.name,
            actor: { userId: principal.userId, role: principal.primaryRole, name: null },
            changes: diffFields(
              { policy: existing?.policy ?? null, name: existing?.name ?? null },
              { policy: input.policy, name: input.name },
            ),
            requestId: (request as { requestId?: string }).requestId ?? null,
            ipAddress: request.ip ?? null,
            userAgent: typeof request.headers["user-agent"] === "string" ? request.headers["user-agent"] : null,
          });

          const labels = await resolveScopeLabels([saved as { scope: string; scopeRefId: unknown }]);
          sendSuccess(response, serialisePolicyRow(saved as AttendancePolicyRowFields & { _id: unknown }, labels));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/settings/attendance-policies/:id/archive",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("settings:manage"),
    validateParams(idParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const principal = principalOf(request);
          const { id } = request.validated?.params as { id: string };
          const reason = typeof request.body === "object" && request.body !== null
            ? String((request.body as { reason?: unknown }).reason ?? "Archived by administrator")
            : "Archived by administrator";

          const existing = await AttendancePolicyModel.findById(id).lean();
          if (!existing) throw new Error("not found");

          await settings.archiveAttendancePolicy(id, principal.userId, reason);
          await deps.audit.record({
            action: "settings.updated",
            resourceType: "AttendancePolicy",
            resourceId: id,
            resourceLabel: existing.name,
            actor: { userId: principal.userId, role: principal.primaryRole, name: null },
            changes: [{ field: "status", before: "active", after: "archived" }],
            reason,
            requestId: (request as { requestId?: string }).requestId ?? null,
            ipAddress: request.ip ?? null,
            userAgent: typeof request.headers["user-agent"] === "string" ? request.headers["user-agent"] : null,
          });

          sendCreated(response, { id, status: "archived" });
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  // ————————————————————————————— assessment schemes —————————————————————————————

  router.get(
    "/settings/assessment-schemes",
    deps.authenticate,
    deps.requirePermission("settings:read"),
    (_request, response, next) => {
      void (async () => {
        try {
          const rows = await AssessmentSchemeModel.find().sort({ scope: 1, name: 1 }).lean();
          const labels = await resolveScopeLabels(rows);
          sendSuccess(
            response,
            rows.map((row) => serialiseSchemeRow(row as AssessmentSchemeRowFields & { _id: unknown }, labels)),
          );
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.put(
    "/settings/assessment-schemes",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("settings:manage"),
    validateBody(upsertAssessmentSchemeRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const principal = principalOf(request);
          const input = bodyOf<UpsertAssessmentSchemeRequest>(request);
          const existing = await AssessmentSchemeModel.findOne({
            scope: input.scope,
            scopeRefId: input.scopeRefId ?? null,
          }).lean();

          const saved = await settings.upsertAssessmentScheme(
            input,
            principal.userId,
          );

          await deps.audit.record({
            action: "settings.updated",
            resourceType: "AssessmentScheme",
            resourceId: toId((saved as { _id: unknown })._id),
            resourceLabel: input.name,
            actor: { userId: principal.userId, role: principal.primaryRole, name: null },
            changes: diffFields(
              { scheme: existing?.scheme ?? null, name: existing?.name ?? null },
              { scheme: input.scheme, name: input.name },
            ),
            requestId: (request as { requestId?: string }).requestId ?? null,
            ipAddress: request.ip ?? null,
            userAgent: typeof request.headers["user-agent"] === "string" ? request.headers["user-agent"] : null,
          });

          const labels = await resolveScopeLabels([saved as { scope: string; scopeRefId: unknown }]);
          sendSuccess(response, serialiseSchemeRow(saved as AssessmentSchemeRowFields & { _id: unknown }, labels));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/settings/assessment-schemes/:id/archive",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("settings:manage"),
    validateParams(idParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const principal = principalOf(request);
          const { id } = request.validated?.params as { id: string };
          const reason = typeof request.body === "object" && request.body !== null
            ? String((request.body as { reason?: unknown }).reason ?? "Archived by administrator")
            : "Archived by administrator";

          const existing = await AssessmentSchemeModel.findById(id).lean();
          if (!existing) throw new Error("not found");

          await settings.archiveAssessmentScheme(id, principal.userId, reason);
          await deps.audit.record({
            action: "settings.updated",
            resourceType: "AssessmentScheme",
            resourceId: id,
            resourceLabel: existing.name,
            actor: { userId: principal.userId, role: principal.primaryRole, name: null },
            changes: [{ field: "status", before: "active", after: "archived" }],
            reason,
            requestId: (request as { requestId?: string }).requestId ?? null,
            ipAddress: request.ip ?? null,
            userAgent: typeof request.headers["user-agent"] === "string" ? request.headers["user-agent"] : null,
          });

          sendCreated(response, { id, status: "archived" });
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  return router;
}

export { buildPaginationMeta, type Permission };
