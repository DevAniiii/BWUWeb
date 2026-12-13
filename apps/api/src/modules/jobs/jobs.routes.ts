import { Router } from "express";

import {
  listJobsQuerySchema,
  retryJobRequestSchema,
  type JobQueueHealth,
} from "@ams/contracts";

import type { Deps } from "../module-deps.js";
import { principalOf } from "../module-deps.js";
import { bodyOf, idParamSchema, queryOf, validateBody, validateParams, validateQuery } from "../../infra/http/validate.js";
import { sendPaginated, sendSuccess } from "../../infra/http/respond.js";
import { createJobsService } from "./jobs.service.js";

export function createJobsRouter(deps: Deps): Router {
  const router = Router();
  const jobs = createJobsService(deps);

  router.get(
    "/admin/jobs",
    deps.authenticate,
    deps.requirePermission("job:read"),
    validateQuery(listJobsQuerySchema),
    (request, response, next) => {
      void (async () => {
        try {
          const query = queryOf<ReturnType<typeof listJobsQuerySchema.parse>>(request);
          const page = await jobs.list(query);
          sendPaginated(response, page.data, page.meta.pagination);
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/admin/jobs/health",
    deps.authenticate,
    deps.requirePermission("job:read"),
    (_request, response, next) => {
      void (async () => {
        try {
          const health: JobQueueHealth = await jobs.queueHealth();
          sendSuccess(response, health);
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/admin/jobs/:id",
    deps.authenticate,
    deps.requirePermission("job:read"),
    validateParams(idParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          sendSuccess(response, await jobs.get(id));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/admin/jobs/:id/retry",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("job:manage"),
    validateParams(idParamSchema),
    validateBody(retryJobRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const input = bodyOf<ReturnType<typeof retryJobRequestSchema.parse>>(request);
          sendSuccess(response, await jobs.retry(id, input, principalOf(request).userId));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/admin/jobs/:id/cancel",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("job:manage"),
    validateParams(idParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          sendSuccess(response, await jobs.cancel(id, principalOf(request).userId));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  return router;
}
