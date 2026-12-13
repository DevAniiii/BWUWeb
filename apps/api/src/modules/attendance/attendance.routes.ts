import { Router, type Request } from "express";

import {
  attendanceHistoryQuerySchema,
  buildPaginationMeta,
  cancelAttendanceSessionRequestSchema,
  correctAttendanceRecordRequestSchema,
  createAttendanceSessionRequestSchema,
  listAttendanceSessionsQuerySchema,
  offeringRosterQuerySchema,
  saveAttendanceRequestSchema,
  type SaveAttendanceRequest,
} from "@ams/contracts";

import type { Deps } from "../module-deps.js";
import { principalOf } from "../module-deps.js";
import { bodyOf, idParamSchema, queryOf, validateBody, validateParams, validateQuery } from "../../infra/http/validate.js";
import { sendCreated, sendPaginated, sendSuccess } from "../../infra/http/respond.js";
import { getRequestId } from "../../infra/http/request-context.js";
import { AppError } from "../../infra/errors/app-error.js";
import type { RequestAuditContext } from "./attendance.service.js";
import { createAttendanceService } from "./attendance.service.js";
import { createAttendanceSummaryService } from "./attendance-summary.service.js";

/**
 * Attendance routes.
 *
 * The student-facing endpoints are mounted under `/me/attendance/*` and derive the
 * student's identity from the session alone — **never** from a route parameter, a
 * query string or a request body. That is the whole reason they live at a separate
 * path from the faculty endpoints: a URL that cannot express "another student's id"
 * cannot be manipulated into returning one. Every handler below calls
 * `principalOf(request)` and passes `principal.userId`; there is deliberately no
 * parameter to misuse.
 */

const offeringIdParamSchema = idParamSchema;
const sessionIdParamSchema = idParamSchema;
const recordIdParamSchema = idParamSchema;

export function createAttendanceRouter(deps: Deps): Router {
  const router = Router();
  const attendance = createAttendanceService(deps);
  const summaries = createAttendanceSummaryService(deps);

  /** Audit context shared by every mutating handler. */
  function auditContextOf(request: Request): RequestAuditContext {
    const userAgent = request.headers["user-agent"];
    return {
      requestId: getRequestId(request),
      ipAddress: request.ip ?? null,
      userAgent: typeof userAgent === "string" ? userAgent : null,
    };
  }

  // ————————————————————————————— sessions —————————————————————————————

  router.get(
    "/attendance/sessions",
    deps.authenticate,
    deps.requirePermission("attendance:read:any"),
    validateQuery(listAttendanceSessionsQuerySchema),
    (request, response, next) => {
      void (async () => {
        try {
          const query = queryOf<ReturnType<typeof listAttendanceSessionsQuerySchema.parse>>(request);
          const result = await attendance.listSessions(query, principalOf(request));
          sendPaginated(
            response,
            result.rows,
            buildPaginationMeta(result.page, result.pageSize, result.total),
          );
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/attendance/sessions",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("attendance:session:create"),
    deps.idempotency,
    validateBody(createAttendanceSessionRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const input = bodyOf<ReturnType<typeof createAttendanceSessionRequestSchema.parse>>(request);
          const session = await attendance.createSession(
            input,
            principalOf(request),
            auditContextOf(request),
          );
          sendCreated(response, session);
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/attendance/sessions/:id",
    deps.authenticate,
    deps.requirePermission("attendance:read:any"),
    validateParams(sessionIdParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          sendSuccess(response, await attendance.getSession(id, principalOf(request)));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  /**
   * Saves a roster, creating the session first when the client did not pre-create
   * one. `mode: "draft"` persists marks that students never see; `mode: "submit"`
   * makes them authoritative. The body's `records` payload is the same either way,
   * so faculty can mark a class and decide afterwards whether to submit.
   */
  router.put(
    "/attendance/sessions/:id/records",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("attendance:record:write"),
    deps.idempotency,
    validateParams(sessionIdParamSchema),
    validateBody(saveAttendanceRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const input = bodyOf<SaveAttendanceRequest>(request);
          const detail = await attendance.saveRoster(
            id,
            input,
            principalOf(request),
            auditContextOf(request),
          );
          sendSuccess(response, detail);
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  /**
   * Records a roster against a session identified by the payload rather than the
   * path, so the marking screen can submit a class it has not yet created without a
   * second round trip. The unique index on `{courseOfferingId, date, slot}` is what
   * makes this safe: a retry that lost its response collides instead of creating a
   * duplicate session.
   */
  router.post(
    "/attendance/records",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("attendance:record:write"),
    deps.idempotency,
    validateBody(saveAttendanceRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const input = bodyOf<SaveAttendanceRequest>(request);
          if (!input.session?.courseOfferingId) {
            throw new AppError(
              "VALIDATION_FAILED",
              "Supply the course offering, date and period when the class has not been created yet",
              { issues: [{ path: "session.courseOfferingId", code: "required", message: "Required" }] },
            );
          }
          const detail = await attendance.saveRoster(
            null,
            input,
            principalOf(request),
            auditContextOf(request),
          );
          sendSuccess(response, detail);
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/attendance/sessions/:id/cancel",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("attendance:session:cancel"),
    validateParams(sessionIdParamSchema),
    validateBody(cancelAttendanceSessionRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const input = bodyOf<{ reason: string }>(request);
          const session = await attendance.cancelSession(
            id,
            input,
            principalOf(request),
            auditContextOf(request),
          );
          sendSuccess(response, session);
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/attendance/sessions/:id/reopen",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("attendance:record:correct"),
    validateParams(sessionIdParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const session = await attendance.reopenSession(
            id,
            principalOf(request),
            auditContextOf(request),
          );
          sendSuccess(response, session);
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/attendance/sessions/:id/history",
    deps.authenticate,
    deps.requirePermission("attendance:read:any"),
    validateParams(sessionIdParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          sendSuccess(response, await attendance.sessionHistory(id, principalOf(request)));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/attendance/records/:id/correct",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("attendance:record:correct"),
    deps.idempotency,
    validateParams(recordIdParamSchema),
    validateBody(correctAttendanceRecordRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const input = bodyOf<ReturnType<typeof correctAttendanceRecordRequestSchema.parse>>(request);
          const record = await attendance.correctRecord(
            id,
            input,
            principalOf(request),
            auditContextOf(request),
          );
          sendSuccess(response, record);
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  // ————————————————————————————— offering reports —————————————————————————————

  router.get(
    "/attendance/offerings/:id/report",
    deps.authenticate,
    deps.requirePermission("report:read"),
    validateParams(offeringIdParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const principal = principalOf(request);
          await attendance.assertOfferingReadable(id, principal);
          sendSuccess(response, await summaries.summariseOffering({ courseOfferingId: id }));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/attendance/offerings/:id/roster",
    deps.authenticate,
    deps.requirePermission("enrolment:read"),
    validateParams(offeringIdParamSchema),
    validateQuery(offeringRosterQuerySchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const query = queryOf<ReturnType<typeof offeringRosterQuerySchema.parse>>(request);
          const principal = principalOf(request);
          // The scope guard runs before the roster is read, so an unauthorised caller
          // learns nothing about whether the offering exists.
          await attendance.assertOfferingReadable(id, principal);
          const { createCoursesService } = await import("../courses/courses.service.js");
          const courses = createCoursesService(deps);
          sendSuccess(response, await courses.getOfferingRoster(id, principal, query));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/attendance/offerings/:id/export",
    deps.authenticate,
    deps.requirePermission("attendance:export"),
    validateParams(offeringIdParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const from = typeof request.query["from"] === "string" ? request.query["from"] : null;
          const to = typeof request.query["to"] === "string" ? request.query["to"] : null;
          const result = await attendance.exportRegister(
            id,
            { from, to },
            principalOf(request),
            auditContextOf(request),
          );
          // A CSV response is never cached: it contains personal academic data and the
          // query behind it varies by the caller's scope.
          response.setHeader("Content-Type", "text/csv; charset=utf-8");
          response.setHeader(
            "Content-Disposition",
            `attachment; filename="${result.fileName.replace(/"/g, "")}"`,
          );
          response.setHeader("Cache-Control", "no-store");
          response.status(200).send(result.csv);
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  // ————————————————————————————— student self-service —————————————————————————————
  // Identity comes from the session only. There is intentionally no `:studentId`.

  router.get(
    "/me/attendance/summary",
    deps.authenticate,
    deps.requirePermission("attendance:read:self"),
    (request, response, next) => {
      void (async () => {
        try {
          const principal = principalOf(request);
          const termId = typeof request.query["termId"] === "string" ? request.query["termId"] : null;
          sendSuccess(
            response,
            await summaries.summariseStudent({
              studentUserId: principal.userId,
              termId,
            }),
          );
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/me/attendance/history",
    deps.authenticate,
    deps.requirePermission("attendance:read:self"),
    validateQuery(attendanceHistoryQuerySchema),
    (request, response, next) => {
      void (async () => {
        try {
          const principal = principalOf(request);
          const query = queryOf<ReturnType<typeof attendanceHistoryQuerySchema.parse>>(request);
          const result = await summaries.historyForStudent({
            studentUserId: principal.userId,
            courseOfferingId: query.courseOfferingId ?? null,
            termId: query.termId ?? null,
            from: query.from ?? null,
            to: query.to ?? null,
            status: query.status ?? null,
            includeCancelled: query.includeCancelled,
            sortDir: query.sortDir,
            page: query.page,
            pageSize: query.pageSize,
          });
          sendPaginated(
            response,
            result.rows,
            buildPaginationMeta(result.page, result.pageSize, result.total),
          );
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/me/attendance/subjects/:id",
    deps.authenticate,
    deps.requirePermission("attendance:read:self"),
    validateParams(offeringIdParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const principal = principalOf(request);
          sendSuccess(
            response,
            await summaries.subjectDetail({
              studentUserId: principal.userId,
              offeringId: id,
            }),
          );
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  return router;
}
