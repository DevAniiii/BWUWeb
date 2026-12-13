import { Router, type Request, type RequestHandler, type Response } from "express";

import {
  buildPaginationMeta,
  createFacultyAssignmentRequestSchema,
  endFacultyAssignmentRequestSchema,
  listFacultyAssignmentsQuerySchema,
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
import { createAssignmentsService, type AssignmentsService } from "./assignments.service.js";

/**
 * Faculty assignment routes.
 *
 * `POST /:id/end` is modelled as an action rather than a DELETE because an
 * assignment is closed with a reason and an effective date, not removed: the
 * history is what makes a mid-term change of instructor explainable.
 */

const handle =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

export function createAssignmentsRouter(deps: Deps): Router {
  const router = Router();
  const service: AssignmentsService = createAssignmentsService(deps);

  router.get(
    "/faculty-assignments",
    deps.authenticate,
    deps.requirePermission("assignment:read"),
    validateQuery(listFacultyAssignmentsQuerySchema),
    handle(async (req, res) => {
      const query = queryOf<ReturnType<typeof listFacultyAssignmentsQuerySchema.parse>>(req);
      const result = await service.list(query);
      sendPaginated(
        res,
        result.items,
        buildPaginationMeta(query.page, query.pageSize, result.total),
      );
    }),
  );

  router.post(
    "/faculty-assignments",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("assignment:manage"),
    validateBody(createFacultyAssignmentRequestSchema),
    handle(async (req, res) => {
      const created = await service.assign(
        bodyOf<ReturnType<typeof createFacultyAssignmentRequestSchema.parse>>(req),
        principalOf(req).userId,
      );
      sendCreated(res, created);
    }),
  );

  router.post(
    "/faculty-assignments/:id/end",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("assignment:manage"),
    validateParams(idParamSchema),
    validateBody(endFacultyAssignmentRequestSchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      const ended = await service.end(
        id,
        bodyOf<ReturnType<typeof endFacultyAssignmentRequestSchema.parse>>(req),
        principalOf(req).userId,
      );
      sendSuccess(res, ended);
    }),
  );

  return router;
}
