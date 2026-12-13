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

/**
 * Notification routes.
 *
 * Every path is under `/me`, and every handler derives the recipient from
 * `req.auth.userId` only. There is no notification identifier in the path and no
 * user identifier in any parameter, so there is nothing to tamper with in order to
 * read another account's feed or mark their items read.
 *
 * The body of `/me/notifications/read` is optional: omitting `notificationIds`
 * marks everything unread as read, which is exactly what the bell menu's "mark all"
 * action needs. The route therefore accepts an empty object.
 */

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

  // The one value read on every page load, so it is memoised per user.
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

  /**
   * Administrative broadcast.
   *
   * ## Why this is a separate route from `POST /announcements`
   *
   * An announcement is durable content a person reads later; a notification is a message
   * pushed to an account's feed. A registrar often wants both and sometimes only one —
   * "the timetable changed" is a notification, "the 2025 examination policy is published"
   * is an announcement. Keeping them separate gives each the right storage and retention.
   *
   * ## Authorisation
   *
   * Guarded by `announcement:manage`, the existing capability for institutional
   * communication. A broadcast is exactly that: a message from the institution to a group
   * of its members. Introducing a parallel `notification:send` permission would create two
   * capabilities meaning the same thing, and one of them would eventually be granted
   * without the other.
   *
   * ## Why the target schema demands a group
   *
   * `broadcastTargetSchema` refuses a target with no group dimension, so "everyone,
   * everywhere" must be a deliberate choice rather than the default of an untouched form.
   * A broadcast that reaches the whole institution by accident cannot be recalled.
   */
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
