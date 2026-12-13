import { Router } from "express";

import type { Deps } from "../module-deps.js";
import { principalOf } from "../module-deps.js";
import { sendSuccess } from "../../infra/http/respond.js";
import { createDashboardService } from "./dashboard.service.js";

export function createDashboardRouter(deps: Deps): Router {
  const router = Router();
  const dashboards = createDashboardService(deps);

  router.get(
    "/me/dashboard",
    deps.authenticate,
    deps.requirePermission("attendance:read:self"),
    (request, response, next) => {
      void (async () => {
        try {
          sendSuccess(response, await dashboards.student(principalOf(request)));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/faculty/dashboard",
    deps.authenticate,
    deps.requirePermission("attendance:read:any"),
    (request, response, next) => {
      void (async () => {
        try {
          sendSuccess(response, await dashboards.faculty(principalOf(request)));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/admin/dashboard",
    deps.authenticate,
    deps.requirePermission("report:read"),
    deps.requirePermission("settings:read"),
    (request, response, next) => {
      void (async () => {
        try {
          sendSuccess(response, await dashboards.administrator(principalOf(request)));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  return router;
}
