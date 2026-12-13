import { Router, type Request, type RequestHandler, type Response } from "express";

import {
  buildPaginationMeta,
  createCorrectionRequestSchema,
  listCorrectionRequestsQuerySchema,
  reviewCorrectionRequestSchema,
  withdrawCorrectionRequestSchema,
  type ListCorrectionRequestsQuery,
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
import { createCorrectionsService } from "./corrections.service.js";

/**
 * Correction routes.
 *
 * Raising a request needs `correction:request`; deciding one needs
 * `correction:review`. Holding `correction:request` is not enough to review your
 * own request — the service would still record the decision against the reviewer,
 * but the separation is enforced at the route so it cannot be reached at all.
 */

const handle =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

export function createCorrectionsRouter(deps: Deps): Router {
  const router = Router();
  const service = createCorrectionsService(deps);

  const canRequest = deps.requirePermission("correction:request");
  const canReview = deps.requirePermission("correction:review");

  router.get(
    "/corrections",
    deps.authenticate,
    canRequest,
    validateQuery(listCorrectionRequestsQuerySchema),
    handle(async (req, res) => {
      const query = queryOf<ListCorrectionRequestsQuery>(req);
      const page = await service.list(query, principalOf(req));
      sendPaginated(res, page.items, buildPaginationMeta(query.page, query.pageSize, page.total));
    }),
  );

  router.post(
    "/corrections",
    deps.requireCsrf,
    deps.authenticate,
    canRequest,
    validateBody(createCorrectionRequestSchema),
    handle(async (req, res) => {
      const created = await service.request(bodyOf(req), principalOf(req));
      sendCreated(res, created);
    }),
  );

  router.post(
    "/corrections/:id/review",
    deps.requireCsrf,
    deps.authenticate,
    canReview,
    validateParams(idParamSchema),
    validateBody(reviewCorrectionRequestSchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.review(id, bodyOf(req), principalOf(req)));
    }),
  );

  router.post(
    "/corrections/:id/withdraw",
    deps.requireCsrf,
    deps.authenticate,
    canRequest,
    validateParams(idParamSchema),
    validateBody(withdrawCorrectionRequestSchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      const { reason } = bodyOf<{ reason: string }>(req);
      sendSuccess(res, await service.withdraw(id, reason, principalOf(req)));
    }),
  );

  return router;
}
