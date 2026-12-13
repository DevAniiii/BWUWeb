import { Router } from "express";

import {
  exportRequestSchema,
  listReportsQuerySchema,
  type AttendanceShortageReport,
} from "@ams/contracts";

import type { Deps } from "../module-deps.js";
import { principalOf } from "../module-deps.js";
import { bodyOf, idParamSchema, queryOf, validateBody, validateParams, validateQuery } from "../../infra/http/validate.js";
import { sendSuccess } from "../../infra/http/respond.js";
import { getRequestId } from "../../infra/http/request-context.js";
import { createReportsService } from "./reports.service.js";

/**
 * Academic reporting and export.
 *
 * Two response shapes live here and they are deliberately different: a report is JSON
 * consumed by a table, while an export is a CSV download. The export endpoint sets
 * `Content-Disposition` and `no-store` explicitly, because a CSV of personal academic
 * data must never be written to a shared browser cache or a proxy.
 */
export function createReportsRouter(deps: Deps): Router {
  const router = Router();
  const reports = createReportsService(deps);

  router.get(
    "/reports/attendance/offering/:id",
    deps.authenticate,
    deps.requirePermission("report:read"),
    validateParams(idParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          sendSuccess(response, await reports.courseAttendance(id, principalOf(request)));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/reports/assessment/offering/:id",
    deps.authenticate,
    deps.requirePermission("report:read"),
    validateParams(idParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          sendSuccess(response, await reports.courseAssessment(id, principalOf(request)));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  /**
   * The shortage list.
   *
   * Served as a paginated envelope even though the service computes the full ordered
   * set, because `total` is what the UI needs to show "142 students below the
   * requirement" without loading all of them.
   */
  router.get(
    "/reports/attendance/shortages",
    deps.authenticate,
    deps.requirePermission("report:read"),
    validateQuery(listReportsQuerySchema),
    (request, response, next) => {
      void (async () => {
        try {
          const query = queryOf<ReturnType<typeof listReportsQuerySchema.parse>>(request);
          const report: AttendanceShortageReport = await reports.attendanceShortage(
            query,
            principalOf(request),
          );
          sendSuccess(response, report.rows, {
            meta: {
              scope: report.scope,
              policy: report.policy,
              total: report.total,
              generatedAt: report.generatedAt,
              pagination: {
                page: query.page,
                pageSize: query.pageSize,
                total: report.total,
                totalPages: report.total === 0 ? 1 : Math.ceil(report.total / query.pageSize),
                hasNextPage: query.page * query.pageSize < report.total,
                hasPreviousPage: query.page > 1,
              },
            },
          });
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/reports/export",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("report:export"),
    validateBody(exportRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const input = bodyOf<ReturnType<typeof exportRequestSchema.parse>>(request);
          const principal = principalOf(request);
          const result = await reports.exportDataset(input, principal);

          // Exporting academic records is itself an auditable act.
          await deps.audit.record({
            action: "data.exported",
            resourceType: "Export",
            resourceId: input.courseOfferingId ?? null,
            resourceLabel: `${input.dataset} (${result.rowCount} rows)`,
            actor: { userId: principal.userId, role: principal.primaryRole, name: null },
            changes: [{ field: "dataset", before: null, after: input.dataset }],
            requestId: getRequestId(request),
            ipAddress: request.ip ?? null,
            userAgent:
              typeof request.headers["user-agent"] === "string"
                ? request.headers["user-agent"]
                : null,
          });

          response.setHeader("Content-Type", "text/csv; charset=utf-8");
          // The filename has already been sanitised by `safeFileName`, so it cannot
          // carry a quote or newline into the header.
          response.setHeader(
            "Content-Disposition",
            `attachment; filename="${result.fileName}"`,
          );
          response.setHeader("Cache-Control", "no-store");
          response.setHeader("X-Export-Row-Count", String(result.rowCount));
          response.status(200).send(result.csv);
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  return router;
}
