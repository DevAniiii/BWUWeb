import type { Router } from "express";

import type { Container } from "./container.js";
import { createHealthRouter } from "./modules/health/index.js";
import { createOpenApiRouter } from "./modules/openapi/index.js";

/**
 * Operational routes, mounted outside the versioned API prefix.
 *
 * These are the endpoints an orchestrator, a monitoring system or a developer needs,
 * and they are deliberately separated from `/api/v1` for three reasons:
 *
 *  1. **A probe must not depend on the versioned router constructing successfully.** If
 *     a module router failed to build, the process should still be able to answer
 *     "are you alive?" so the orchestrator can make an informed decision rather than
 *     guessing from a connection refusal.
 *  2. **A reverse proxy usually treats them differently.** `/health` and `/metrics` are
 *     commonly bound to an internal listener, while `/api` is public.
 *  3. **They are not part of the product's contract.** Versioning them would imply a
 *     stability promise the application does not intend to make.
 *
 * `createOperationalRouters` is a function rather than a constant because the routers
 * close over live dependencies: the reachability of MongoDB and Redis is read at probe
 * time, not at construction time.
 */
export interface OperationalRouterMount {
  readonly path: string;
  readonly router: Router;
}

export async function createOperationalRouters(
  container: Container,
): Promise<OperationalRouterMount[]> {
  const { deps } = container;

  const mounts: OperationalRouterMount[] = [
    // Liveness and readiness, at the root so a probe URL does not carry the API prefix.
    { path: "/", router: createHealthRouter(deps) },
  ];

  /**
   * The module routers that make up the API surface.
   *
   * Imported dynamically so that a failure to load one module produces a clear startup
   * error naming it, instead of an opaque module-resolution failure at the top of the
   * entry point.
   */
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

  /**
   * The support routers are mounted under the same versioned prefix as the core ones, so
   * this list is the single place the product's URL space is completed. `routes.ts`
   * owns the core (identity, structure, attendance, assessments); this owns the rest,
   * because these modules are the ones that depend on the core and are therefore
   * mounted after it.
   */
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

  /**
   * The published specification and its browsable rendering, at both the root and the
   * versioned prefix. Two instances rather than one mounted twice: each router keeps its
   * own lazily built document, and sharing one would make the two mounts fail together
   * for a reason neither of them owns.
   */
  mounts.push({ path: "/", router: createOpenApiRouter(deps) });
  mounts.push({ path: apiBase, router: createOpenApiRouter(deps) });

  return mounts;
}
