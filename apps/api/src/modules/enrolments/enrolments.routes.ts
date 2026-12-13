import { Router, type Request, type RequestHandler, type Response } from "express";

import {
  buildPaginationMeta,
  createEnrolmentsRequestSchema,
  dropEnrolmentsRequestSchema,
  listEnrolmentsQuerySchema,
  type EnrolmentMutationResult,
} from "@ams/contracts";

import { sendCreated, sendPaginated, sendSuccess } from "../../infra/http/respond.js";
import { bodyOf, queryOf, validateBody, validateQuery } from "../../infra/http/validate.js";
import { principalOf, type Deps } from "../module-deps.js";
import { createEnrolmentsService, type EnrolmentsService } from "./enrolments.service.js";

/**
 * Enrolment routes.
 *
 * The offering roster is served by `GET /course-offerings/:id/roster` in the
 * courses module — the single implementation of that read. This router exposes only
 * the mutations and the administrative list, so there is no second roster payload
 * that could drift out of step with the first.
 */

const handle =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

export function createEnrolmentsRouter(deps: Deps): Router {
  const router = Router();
  const service: EnrolmentsService = createEnrolmentsService(deps);

  router.get(
    "/enrolments",
    deps.authenticate,
    deps.requirePermission("enrolment:read"),
    validateQuery(listEnrolmentsQuerySchema),
    handle(async (req, res) => {
      const query = queryOf<ReturnType<typeof listEnrolmentsQuerySchema.parse>>(req);
      const result = await service.list(query, principalOf(req));
      sendPaginated(
        res,
        result.items,
        buildPaginationMeta(query.page, query.pageSize, result.total),
      );
    }),
  );

  router.post(
    "/enrolments",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("enrolment:manage"),
    validateBody(createEnrolmentsRequestSchema),
    handle(async (req, res) => {
      const result: EnrolmentMutationResult = await service.enrol(
        bodyOf<ReturnType<typeof createEnrolmentsRequestSchema.parse>>(req),
        principalOf(req).userId,
      );
      sendCreated(res, result);
    }),
  );

  router.post(
    "/enrolments/drop",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("enrolment:manage"),
    validateBody(dropEnrolmentsRequestSchema),
    handle(async (req, res) => {
      const result = await service.drop(
        bodyOf<ReturnType<typeof dropEnrolmentsRequestSchema.parse>>(req),
        principalOf(req).userId,
      );
      sendSuccess(res, result);
    }),
  );

  return router;
}
