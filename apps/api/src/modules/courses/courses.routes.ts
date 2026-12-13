import { Router, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";

import {
  buildPaginationMeta,
  courseTypeSchema,
  createCourseOfferingRequestSchema,
  createCourseRequestSchema,
  listCourseOfferingsQuerySchema,
  listCoursesQuerySchema,
  offeringRosterQuerySchema,
  reasonSchema,
  updateCourseOfferingRequestSchema,
  type ListCourseOfferingsQuery,
  type OfferingRoster,
} from "@ams/contracts";

import { sendCreated, sendPaginated, sendSuccess } from "../../infra/http/respond.js";
import {
  bodyOf,
  idParamSchema,
  paramsOf,
  queryOf,
  validateBody,
  validateParams,
  validateQuery,
} from "../../infra/http/validate.js";
import { principalOf, type Deps } from "../module-deps.js";
import {
  createCoursesService,
  type CreateCourseInput,
  type UpdateCourseInput,
} from "./courses.service.js";

/**
 * Course and offering routes.
 *
 * Scope is enforced in the service, not here: `listOfferings` intersects the
 * caller's `mine` scope, and the roster endpoint re-checks that the caller actually
 * teaches the offering. The route only guarantees that a permission check happened
 * before any of that runs.
 */

const archiveRequestSchema = z.object({ reason: reasonSchema });

/**
 * Partial course update, with the contract's `courseType` default removed.
 *
 * `updateCourseRequestSchema` is `createCourseRequestSchema.partial()`, and Zod's
 * `.partial()` keeps a field's `.default()`: a PATCH that omitted `courseType` would
 * parse to `"theory"` and silently re-type a practical course. This is the same
 * field set with the same per-field rules — only the default is gone, so a partial
 * update stays partial.
 */
const updateCourseBodySchema = createCourseRequestSchema
  .omit({ courseType: true })
  .partial()
  .extend({ courseType: courseTypeSchema.optional() });

const handle =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

export function createCoursesRouter(deps: Deps): Router {
  const router = Router();
  const service = createCoursesService(deps);

  // ————————————————————————— Courses —————————————————————————

  router.get(
    "/courses",
    deps.authenticate,
    deps.requirePermission("course:read"),
    validateQuery(listCoursesQuerySchema),
    handle(async (req, res) => {
      const query = queryOf<z.infer<typeof listCoursesQuerySchema>>(req);
      const result = await service.listCourses(query);
      sendPaginated(
        res,
        result.items,
        buildPaginationMeta(query.page, query.pageSize, result.total),
      );
    }),
  );

  router.post(
    "/courses",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("course:manage"),
    validateBody(createCourseRequestSchema),
    handle(async (req, res) => {
      const created = await service.createCourse(
        bodyOf<CreateCourseInput>(req),
        principalOf(req).userId,
      );
      sendCreated(res, created);
    }),
  );

  router.get(
    "/courses/:id",
    deps.authenticate,
    deps.requirePermission("course:read"),
    validateParams(idParamSchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.getCourse(id));
    }),
  );

  router.patch(
    "/courses/:id",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("course:manage"),
    validateParams(idParamSchema),
    validateBody(updateCourseBodySchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      const updated = await service.updateCourse(
        id,
        bodyOf<UpdateCourseInput>(req),
        principalOf(req).userId,
      );
      sendSuccess(res, updated);
    }),
  );

  router.post(
    "/courses/:id/archive",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("course:manage"),
    validateParams(idParamSchema),
    validateBody(archiveRequestSchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      const { reason } = bodyOf<{ reason: string }>(req);
      sendSuccess(res, await service.archiveCourse(id, reason, principalOf(req).userId));
    }),
  );

  // ————————————————————————— Offerings —————————————————————————

  router.get(
    "/course-offerings",
    deps.authenticate,
    deps.requirePermission("offering:read"),
    validateQuery(listCourseOfferingsQuerySchema),
    handle(async (req, res) => {
      const query = queryOf<ListCourseOfferingsQuery>(req);
      const result = await service.listOfferings(query, principalOf(req));
      sendPaginated(
        res,
        result.items,
        buildPaginationMeta(query.page, query.pageSize, result.total),
      );
    }),
  );

  router.post(
    "/course-offerings",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("offering:manage"),
    validateBody(createCourseOfferingRequestSchema),
    handle(async (req, res) => {
      const created = await service.createOffering(
        bodyOf<z.infer<typeof createCourseOfferingRequestSchema>>(req),
        principalOf(req).userId,
      );
      sendCreated(res, created);
    }),
  );

  router.get(
    "/course-offerings/:id",
    deps.authenticate,
    deps.requirePermission("offering:read"),
    validateParams(idParamSchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.getOffering(id));
    }),
  );

  router.patch(
    "/course-offerings/:id",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("offering:manage"),
    validateParams(idParamSchema),
    validateBody(updateCourseOfferingRequestSchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      const updated = await service.updateOffering(
        id,
        bodyOf<z.infer<typeof updateCourseOfferingRequestSchema>>(req),
        principalOf(req).userId,
      );
      sendSuccess(res, updated);
    }),
  );

  router.post(
    "/course-offerings/:id/archive",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("offering:manage"),
    validateParams(idParamSchema),
    validateBody(archiveRequestSchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      const { reason } = bodyOf<{ reason: string }>(req);
      sendSuccess(res, await service.archiveOffering(id, reason, principalOf(req).userId));
    }),
  );

  // The roster is a purpose-built read for attendance and marks entry. It is the
  // single implementation of "who is on this offering"; the enrolment module
  // deliberately exposes no second copy.
  router.get(
    "/course-offerings/:id/roster",
    deps.authenticate,
    deps.requirePermission("offering:read"),
    validateParams(idParamSchema),
    validateQuery(offeringRosterQuerySchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      const query = queryOf<z.infer<typeof offeringRosterQuerySchema>>(req);
      const roster: OfferingRoster = await service.getOfferingRoster(id, principalOf(req), {
        includeDropped: query.includeDropped,
        ...(query.search ? { search: query.search } : {}),
      });
      sendSuccess(res, roster);
    }),
  );

  return router;
}
