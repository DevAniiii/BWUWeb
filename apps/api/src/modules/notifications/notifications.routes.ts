import { Router, type Request, type RequestHandler, type Response } from "express";

import {
  broadcastNotificationRequestSchema,
  broadcastTargetSchema,
  buildPaginationMeta,
  listNotificationsQuerySchema,
  markNotificationsReadRequestSchema,
  type BroadcastNotificationRequest,
  type BroadcastTarget,
  type ListNotificationsQuery,
  type MarkNotificationsReadRequest,
} from "@ams/contracts";

import { sendCreated, sendPaginated, sendSuccess } from "../../infra/http/respond.js";
import { validationError } from "../../infra/errors/app-error.js";
import {
  bodyOf,
  queryOf,
  validateBody,
  validateQuery,
} from "../../infra/http/validate.js";
import { principalOf, type Deps } from "../module-deps.js";
import { createNotificationsService } from "./notifications.service.js";


const handle =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

export function createNotificationsRouter(deps: Deps): Router {
  const router = Router();
  const service = createNotificationsService(deps);

  router.get(
    "/me/notifications",
    deps.authenticate,
    validateQuery(listNotificationsQuerySchema),
    handle(async (req, res) => {
      const query = queryOf<ListNotificationsQuery>(req);
      const page = await service.list(principalOf(req).userId, query);
      sendPaginated(res, page.items, buildPaginationMeta(query.page, query.pageSize, page.total));
    }),
  );

  router.get(
    "/me/notifications/count",
    deps.authenticate,
    handle(async (req, res) => {
      sendSuccess(res, await service.unreadCount(principalOf(req).userId));
    }),
  );

  router.post(
    "/me/notifications/read",
    deps.requireCsrf,
    deps.authenticate,
    validateBody(markNotificationsReadRequestSchema),
    handle(async (req, res) => {
      const { notificationIds } = bodyOf<MarkNotificationsReadRequest>(req);
      const result = await service.markRead(principalOf(req).userId, notificationIds);
      sendSuccess(res, result);
    }),
  );

  const canBroadcast = deps.requirePermission("announcement:manage");

  router.get(
    "/admin/notifications/target-preview",
    deps.authenticate,
    canBroadcast,
    handle(async (req, res) => {
      const parsed = broadcastTargetSchema.safeParse({
        audience: (req.query["audience"] as string | undefined) ?? "students",
        departmentId: (req.query["departmentId"] as string | undefined) ?? null,
        programmeId: (req.query["programmeId"] as string | undefined) ?? null,
        batchId: (req.query["batchId"] as string | undefined) ?? null,
        sectionId: (req.query["sectionId"] as string | undefined) ?? null,
        termId: (req.query["termId"] as string | undefined) ?? null,
      });
      if (!parsed.success) {
        throw validationError(
          "Choose at least one group to send to",
          parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            code: "invalid_value",
            message: issue.message,
          })),
        );
      }
      sendSuccess(res, await service.previewBroadcast(parsed.data as BroadcastTarget));
    }),
  );

  router.post(
    "/admin/notifications/broadcast",
    deps.authenticate,
    canBroadcast,
    validateBody(broadcastNotificationRequestSchema),
    handle(async (req, res) => {
      sendCreated(res, await service.broadcast(bodyOf(req) as BroadcastNotificationRequest));
    }),
  );

  return router;
}
