import { Router } from "express";

import {
  AUDIT_ACTION_LABELS,
  buildPaginationMeta,
  listAuditLogsQuerySchema,
  type AuditLogDto,
} from "@ams/contracts";

import type { Deps } from "../module-deps.js";
import { idParamSchema, queryOf, validateParams, validateQuery } from "../../infra/http/validate.js";
import { sendPaginated, sendSuccess } from "../../infra/http/respond.js";
import { notFound } from "../../infra/errors/app-error.js";
import { requireIso, toId, toUserRef } from "../../infra/serialisation.js";
import { AuditLogModel, type AuditLogFields } from "./audit.model.js";


function toAuditDto(document: AuditLogFields & { _id: unknown }): AuditLogDto {
  return {
    id: toId(document._id),
    action: document.action as AuditLogDto["action"],
    actionLabel: AUDIT_ACTION_LABELS[document.action as AuditLogDto["action"]] ?? document.action,
    actor: toUserRef({
      _id: document.actorUserId,
      fullName: document.actorName,
      email: null,
      photoUrl: null,
    }),
    actorRole: document.actorRole,
    resourceType: document.resourceType,
    resourceId: document.resourceId ? toId(document.resourceId) : null,
    resourceLabel: document.resourceLabel,
    changes: (document.changes ?? []).map((change) => ({
      field: change.field,
      before: change.before,
      after: change.after,
    })),
    reason: document.reason,
    requestId: document.requestId,
    ipAddress: document.ipAddress,
    userAgent: document.userAgent,
    at: requireIso(document.at),
  };
}

async function resolveActorNames(
  rows: ReadonlyArray<{ actorUserId: unknown; actorName: string | null }>,
): Promise<Map<string, string>> {
  const missing = [
    ...new Set(
      rows
        .filter((row) => !row.actorName && row.actorUserId)
        .map((row) => toId(row.actorUserId)),
    ),
  ];
  if (missing.length === 0) return new Map();
  const { UserModel } = await import("../users/user.model.js");
  const users = await UserModel.find({ _id: { $in: missing } }, { name: 1 }).lean();
  return new Map(users.map((user) => [toId(user._id), String(user.name ?? "")]));
}

export function createAuditRouter(deps: Deps): Router {
  const router = Router();

  router.get(
    "/audit-logs",
    deps.authenticate,
    deps.requirePermission("audit:read"),
    validateQuery(listAuditLogsQuerySchema),
    (request, response, next) => {
      void (async () => {
        try {
          const query = queryOf<ReturnType<typeof listAuditLogsQuerySchema.parse>>(request);

          const filter: Record<string, unknown> = {};
          if (query.action) filter["action"] = query.action;
          if (query.actorUserId) filter["actorUserId"] = query.actorUserId;
          if (query.resourceType) filter["resourceType"] = query.resourceType;
          if (query.resourceId) filter["resourceId"] = query.resourceId;
          if (query.requestId) filter["requestId"] = query.requestId;
          if (query.from || query.to) {
            const range: Record<string, Date> = {};
            if (query.from) range["$gte"] = new Date(`${query.from}T00:00:00.000Z`);
            if (query.to) range["$lte"] = new Date(`${query.to}T23:59:59.999Z`);
            filter["at"] = range;
          }
          if (query.search) {
            const term = query.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").slice(0, 120);
            filter["$or"] = [
              { resourceLabel: { $regex: term, $options: "i" } },
              { reason: { $regex: term, $options: "i" } },
            ];
          }

          const skip = (query.page - 1) * query.pageSize;
          const [rows, total] = await Promise.all([
            AuditLogModel.find(filter).sort({ at: -1, _id: -1 }).skip(skip).limit(query.pageSize).lean(),
            AuditLogModel.countDocuments(filter),
          ]);

          const typedRows = rows as Array<AuditLogFields & { _id: unknown }>;
          const names = await resolveActorNames(typedRows);
          sendPaginated(
            response,
            typedRows.map((row) =>
              toAuditDto({
                ...row,
                actorName: row.actorName ?? names.get(toId(row.actorUserId)) ?? null,
              } as AuditLogFields & { _id: unknown }),
            ),
            buildPaginationMeta(query.page, query.pageSize, total),
          );
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/audit-logs/:id",
    deps.authenticate,
    deps.requirePermission("audit:read"),
    validateParams(idParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const row = await AuditLogModel.findById(id).lean();
          if (!row) throw notFound("Audit entry");
          const typed = row as AuditLogFields & { _id: unknown };
          const names = await resolveActorNames([typed]);
          sendSuccess(
            response,
            toAuditDto({
              ...typed,
              actorName: typed.actorName ?? names.get(toId(typed.actorUserId)) ?? null,
            } as AuditLogFields & { _id: unknown }),
          );
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/audit-logs/resource/:resourceType/:resourceId",
    deps.authenticate,
    deps.requirePermission("audit:read"),
    (request, response, next) => {
      void (async () => {
        try {
          const { resourceType, resourceId } = request.params;
          if (!/^[A-Za-z_]{2,64}$/.test(resourceType)) {
            throw notFound("Resource type");
          }
          const rows = await AuditLogModel.find({ resourceType, resourceId })
            .sort({ at: -1 })
            .limit(200)
            .lean();
          sendSuccess(
            response,
            rows.map((row) => toAuditDto(row as AuditLogFields & { _id: unknown })),
          );
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  return router;
}
