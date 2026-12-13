import type { Router } from "express";

import type { Container } from "./container.js";
import { createHealthRouter } from "./modules/health/index.js";
import { createOpenApiRouter } from "./modules/openapi/index.js";

export interface OperationalRouterMount {
  readonly path: string;
  readonly router: Router;
}

export async function createOperationalRouters(
  container: Container,
): Promise<OperationalRouterMount[]> {
  const { deps } = container;

  const mounts: OperationalRouterMount[] = [
    { path: "/", router: createHealthRouter(deps) },
  ];

  const { createAnnouncementsRouter } = await import("./modules/announcements/index.js");
  const { createAuditRouter } = await import("./modules/audit/index.js");
  const { createCorrectionsRouter } = await import("./modules/corrections/index.js");
  const { createDashboardRouter } = await import("./modules/dashboard/index.js");
  const { createImportsRouter } = await import("./modules/imports/index.js");
  const { createJobsRouter } = await import("./modules/jobs/index.js");
  const { createNotificationsRouter } = await import("./modules/notifications/index.js");
  const { createReportsRouter } = await import("./modules/reports/index.js");
  const { createSettingsRouter } = await import("./modules/settings/index.js");

  const apiBase = deps.env.API_BASE_PATH;

  mounts.push(
    { path: apiBase, router: createDashboardRouter(deps) },
    { path: apiBase, router: createReportsRouter(deps) },
    { path: apiBase, router: createAnnouncementsRouter(deps) },
    { path: apiBase, router: createNotificationsRouter(deps) },
    { path: apiBase, router: createCorrectionsRouter(deps) },
    { path: apiBase, router: createSettingsRouter(deps) },
    { path: apiBase, router: createAuditRouter(deps) },
    { path: apiBase, router: createJobsRouter(deps) },
    { path: apiBase, router: createImportsRouter(deps) },
  );

  mounts.push({ path: "/", router: createOpenApiRouter(deps) });
  mounts.push({ path: apiBase, router: createOpenApiRouter(deps) });

  return mounts;
}
