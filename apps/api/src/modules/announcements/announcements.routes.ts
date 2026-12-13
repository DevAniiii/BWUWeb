import { Router, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";

import {
  buildPaginationMeta,
  createAnnouncementRequestSchema,
  listAnnouncementsQuerySchema,
  markAnnouncementReadRequestSchema,
  updateAnnouncementRequestSchema,
  type ListAnnouncementsQuery,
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
import { createAnnouncementsService } from "./announcements.service.js";

/**
 * Announcement routes.
 *
 * Two feeds share one service: `/announcements` is the audience-matched viewer
 * feed and `/admin/announcements` is the unfiltered management list. The latter
 * requires `announcement:manage` because it exposes drafts and archived items
 * whose bodies were never meant for the audience they were drafted for.
 */

const archiveBodySchema = z.object({
  reason: z.string().trim().min(3).max(300).optional(),
});

const handle =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

export function createAnnouncementsRouter(deps: Deps): Router {
  const router = Router();
  const service = createAnnouncementsService(deps);

  const canRead = deps.requirePermission("announcement:read");
  const canManage = deps.requirePermission("announcement:manage");

  // The viewer's own feed: published, unexpired and audience-matched.
  router.get(
    "/announcements",
    deps.authenticate,
    canRead,
    validateQuery(listAnnouncementsQuerySchema),
    handle(async (req, res) => {
      const query = queryOf<ListAnnouncementsQuery>(req);
      const page = await service.listForViewer(principalOf(req), query);
      sendPaginated(res, page.items, buildPaginationMeta(query.page, query.pageSize, page.total));
    }),
  );

  // Management list, including drafts and archived items.
  router.get(
    "/admin/announcements",
    deps.authenticate,
    canManage,
    validateQuery(listAnnouncementsQuerySchema),
    handle(async (req, res) => {
      const query = queryOf<ListAnnouncementsQuery>(req);
      const page = await service.listForAdmin(query);
      sendPaginated(res, page.items, buildPaginationMeta(query.page, query.pageSize, page.total));
    }),
  );

  router.post(
    "/announcements",
    deps.requireCsrf,
    deps.authenticate,
    canManage,
    validateBody(createAnnouncementRequestSchema),
    handle(async (req, res) => {
      const created = await service.create(bodyOf(req), principalOf(req));
      sendCreated(res, created);
    }),
  );

  router.patch(
    "/announcements/:id",
    deps.requireCsrf,
    deps.authenticate,
    canManage,
    validateParams(idParamSchema),
    validateBody(updateAnnouncementRequestSchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      const updated = await service.update(id, bodyOf(req), principalOf(req));
      sendSuccess(res, updated);
    }),
  );

  router.post(
    "/announcements/:id/publish",
    deps.requireCsrf,
    deps.authenticate,
    canManage,
    validateParams(idParamSchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.publish(id, principalOf(req)));
    }),
  );

  router.post(
    "/announcements/:id/archive",
    deps.requireCsrf,
    deps.authenticate,
    canManage,
    validateParams(idParamSchema),
    validateBody(archiveBodySchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      const { reason } = bodyOf<{ reason?: string }>(req);
      sendSuccess(res, await service.archive(id, principalOf(req), reason));
    }),
  );

  // Read receipts. Idempotent by construction: the unique key makes a repeat a
  // no-op, so a client may re-send the same batch after a dropped response.
  router.post(
    "/announcements/read",
    deps.requireCsrf,
    deps.authenticate,
    canRead,
    validateBody(markAnnouncementReadRequestSchema),
    handle(async (req, res) => {
      const { announcementIds } = bodyOf<{ announcementIds: string[] }>(req);
      const result = await service.markRead(principalOf(req).userId, announcementIds);
      sendSuccess(res, result);
    }),
  );

  return router;
}
