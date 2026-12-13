import { Router } from "express";

import type { Deps } from "../module-deps.js";
import { principalOf } from "../module-deps.js";
import { sendSuccess } from "../../infra/http/respond.js";
import { createDashboardService } from "./dashboard.service.js";

/**
 * Dashboard endpoints.
 *
 * Three routes, one per portal. They exist as purpose-built summaries rather than being
 * assembled by the client from the resource APIs, and the reasoning is in
 * `dashboard.service.ts`: a dashboard built from six requests renders in six visible
 * stages, and — more seriously — deciding in the browser what "below the attendance
 * requirement" means is how two parts of a product come to disagree about a student's
 * standing.
 *
 * Permissions are checked here; the *scope* is checked in the service, because only it
 * knows which offerings and students the payload covers.
 */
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
          // Identity comes from the session alone — there is no student identifier in
          // the path or the query, so the endpoint cannot be pointed at another account.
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
