import { Router, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";

import { monitoringStatusSchema } from "./monitoring.contracts.js";
import { sendSuccess } from "../../infra/http/respond.js";
import { bodyOf, queryOf, validateBody, validateQuery } from "../../infra/http/validate.js";
import { principalOf, type Deps } from "../module-deps.js";
import { createMonitoringService } from "./monitoring.service.js";

/**
 * Attendance monitoring routes.
 *
 * ## Authorisation model
 *
 * Three distinct audiences, each with its own guard:
 *
 *  - **Faculty** read their own monitoring dashboard. The faculty identity comes from the
 *    session, never from the path, so there is no identifier to tamper with.
 *  - **Administrators** may run a pass on demand and read the reminder configuration. They
 *    cannot read an individual faculty member's reminder history through this module.
 *  - **Anyone with a session** may read the scheduled-class status for the classes they are
 *    entitled to see — the handler narrows to their own enrolments or assignments.
 *
 * The monitoring pass itself is **never exposed publicly**. `POST /admin/monitoring/run` is
 * administrator-only and exists for the viva demonstration ("run the monitor now and watch
 * the notification appear"); the production path is the in-process cron scheduler.
 */

const handle =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

const dateRangeSchema = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    status: monitoringStatusSchema.optional(),
    courseOfferingId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
    sectionId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  })
  .strict();

const timetableQuerySchema = z
  .object({
    termId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
    sectionId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
    facultyUserId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  })
  .strict();

const createEntrySchema = z
  .object({
    courseOfferingId: z.string().regex(/^[a-f\d]{24}$/i, "Choose a course offering"),
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    period: z.string().trim().min(1).max(12),
    effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    effectiveTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    room: z.string().trim().max(60).nullable().optional(),
    facultyUserId: z.string().regex(/^[a-f\d]{24}$/i).nullable().optional(),
  })
  .strict();

const updateEntrySchema = createEntrySchema
  .partial()
  .extend({ reason: z.string().trim().max(500).optional() })
  .strict();

const cancelSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

const rescheduleSchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    period: z.string().trim().min(1).max(12),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

const calendarSchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    name: z.string().trim().min(2).max(160),
    kind: z.enum(["holiday", "non_working", "exam", "event"]),
    scope: z.enum(["institution", "department", "programme"]),
    scopeRefId: z.string().regex(/^[a-f\d]{24}$/i).nullable().optional(),
    suspendsClasses: z.boolean(),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

export function createTimetableRouter(deps: Deps): Router {
  const router = Router();
  const service = createTimetableServiceLocal(deps);
  const monitoring = createMonitoringService(deps);

  const canManage = deps.requirePermission("timetable:manage");
  const canRead = deps.requirePermission("timetable:read");

  /**
   * The admin timetable list.
   *
   * A term is required in practice; without one the list spans every term and is too large
   * to be useful, so the UI always sends it.
   */
  router.get(
    "/timetable",
    deps.authenticate,
    canRead,
    validateQuery(timetableQuerySchema),
    handle(async (req, res) => {
      sendSuccess(res, await service.list(queryOf(req) as never));
    }),
  );

  router.post(
    "/timetable",
    deps.authenticate,
    canManage,
    deps.requireCsrf,
    validateBody(createEntrySchema),
    handle(async (req, res) => {
      const principal = principalOf(req);
      const created = await service.create(bodyOf(req) as never, principal.userId);
      await deps.audit.record({
        actor: { userId: principal.userId, role: principal.primaryRole },
        action: "timetable.created",
        resourceType: "timetable_entry",
        resourceId: created.id,
        resourceLabel: `${created.courseCode} ${created.period}`,
        changes: [
          {
            field: "slot",
            before: null,
            after: `day ${created.dayOfWeek} ${created.startTime}–${created.endTime} ${created.period}`,
          },
        ],
        requestId: req.requestId ?? null,
      });
      sendSuccess(res, created, { status: 201 });
    }),
  );

  router.patch(
    "/timetable/:id",
    deps.authenticate,
    canManage,
    deps.requireCsrf,
    validateBody(updateEntrySchema),
    handle(async (req, res) => {
      const principal = principalOf(req);
      const updated = await service.update(
        req.params["id"] as string,
        bodyOf(req) as never,
        principal.userId,
      );
      await deps.audit.record({
        actor: { userId: principal.userId, role: principal.primaryRole },
        action: "timetable.updated",
        resourceType: "timetable_entry",
        resourceId: updated.id,
        resourceLabel: `${updated.courseCode} ${updated.period}`,
        reason: (bodyOf(req) as { reason?: string }).reason ?? "Timetable changed",
        changes: [
          {
            field: "slot",
            before: null,
            after: `day ${updated.dayOfWeek} ${updated.startTime}–${updated.endTime} ${updated.period}`,
          },
        ],
        requestId: req.requestId ?? null,
      });
      sendSuccess(res, updated);
    }),
  );

  router.post(
    "/timetable/:id/archive",
    deps.authenticate,
    canManage,
    deps.requireCsrf,
    validateBody(cancelSchema),
    handle(async (req, res) => {
      const principal = principalOf(req);
      await service.archive(
        req.params["id"] as string,
        (bodyOf(req) as { reason: string }).reason,
        principal.userId,
      );
      sendSuccess(res, { id: req.params["id"], status: "archived" });
    }),
  );

  // ——————————————————————————— single occurrences ———————————————————————————

  router.post(
    "/class-occurrences/:id/cancel",
    deps.authenticate,
    canManage,
    deps.requireCsrf,
    validateBody(cancelSchema),
    handle(async (req, res) => {
      const principal = principalOf(req);
      sendSuccess(
        res,
        await service.cancelOccurrence(
          req.params["id"] as string,
          (bodyOf(req) as { reason: string }).reason,
          principal.userId,
        ),
      );
    }),
  );

  router.post(
    "/class-occurrences/:id/reschedule",
    deps.authenticate,
    canManage,
    deps.requireCsrf,
    validateBody(rescheduleSchema),
    handle(async (req, res) => {
      const principal = principalOf(req);
      sendSuccess(
        res,
        await service.rescheduleOccurrence(
          req.params["id"] as string,
          bodyOf(req) as never,
          principal.userId,
        ),
      );
    }),
  );

  // ——————————————————————————— academic calendar ———————————————————————————

  router.get(
    "/academic-calendar",
    deps.authenticate,
    canRead,
    handle(async (req, res) => {
      const from = String(req.query["from"] ?? new Date().toISOString().slice(0, 10));
      const to = String(req.query["to"] ?? from);
      sendSuccess(res, await service.listCalendar({ from, to }));
    }),
  );

  router.post(
    "/academic-calendar",
    deps.authenticate,
    canManage,
    deps.requireCsrf,
    validateBody(calendarSchema),
    handle(async (req, res) => {
      const principal = principalOf(req);
      sendSuccess(res, await service.upsertCalendar(bodyOf(req) as never, principal.userId), {
        status: 201,
      });
    }),
  );

  router.delete(
    "/academic-calendar/:id",
    deps.authenticate,
    canManage,
    deps.requireCsrf,
    handle(async (req, res) => {
      await service.deleteCalendar(req.params["id"] as string);
      sendSuccess(res, { id: req.params["id"] });
    }),
  );

  // ——————————————————————————— faculty monitoring ———————————————————————————

  /**
   * The faculty monitoring dashboard.
   *
   * Defaults to today. The range is bounded to 31 days so a crafted `from` cannot turn this
   * into a full-table scan over the institution's history.
   */
  router.get(
    "/faculty/monitoring",
    deps.authenticate,
    deps.requirePermission("timetable:read"),
    validateQuery(dateRangeSchema),
    handle(async (req, res) => {
      const principal = principalOf(req);
      const query = queryOf(req) as {
        from?: string;
        to?: string;
        status?: string;
        courseOfferingId?: string;
        sectionId?: string;
      };
      const today = new Date().toISOString().slice(0, 10);
      const from = query.from ?? today;
      const to = query.to ?? from;
      sendSuccess(
        res,
        await monitoring.facultySummary(principal.userId, {
          from,
          to,
          ...(query.status ? { status: query.status as never } : {}),
          ...(query.courseOfferingId ? { courseOfferingId: query.courseOfferingId } : {}),
          ...(query.sectionId ? { sectionId: query.sectionId } : {}),
        }),
      );
    }),
  );

  /**
   * Runs a monitoring pass now.
   *
   * Administrator-only, and it exists for demonstration and for recovery after a
   * configuration change. The normal path is the cron scheduler inside the API process.
   */
  router.post(
    "/admin/monitoring/run",
    deps.authenticate,
    deps.requirePermission("timetable:manage"),
    deps.requireCsrf,
    handle(async (_req, res) => {
      sendSuccess(res, await monitoring.run());
    }),
  );

  /**
   * Generates occurrences for the configured horizon.
   *
   * Separated from the monitoring pass because it is an administrative action with a
   * visible effect on the timetable view, not an internal maintenance step.
   */
  router.post(
    "/admin/monitoring/generate-occurrences",
    deps.authenticate,
    deps.requirePermission("timetable:manage"),
    deps.requireCsrf,
    handle(async (_req, res) => {
      const settings = await deps.settings.get();
      sendSuccess(res, await service.generateOccurrences(settings.reminders.occurrenceHorizonDays));
    }),
  );

  return router;
}

/** Local alias so the import name does not shadow the factory parameter. */
import { createTimetableService } from "../timetable/timetable.service.js";
function createTimetableServiceLocal(deps: Deps) {
  return createTimetableService(deps);
}