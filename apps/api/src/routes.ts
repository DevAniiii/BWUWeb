import { Router } from "express";

import type { ModuleDeps } from "./modules/module-deps.js";
import { createAcademicRouter } from "./modules/academic/index.js";
import { createAssessmentsRouter } from "./modules/assessments/index.js";
import { createAssignmentsRouter } from "./modules/assignments/index.js";
import { createAttendanceRouter } from "./modules/attendance/index.js";
import { createTimetableRouter } from "./modules/monitoring/monitoring.routes.js";
import { createAuthRouter } from "./modules/auth/index.js";
import { createCoursesRouter } from "./modules/courses/index.js";
import { createEnrolmentsRouter } from "./modules/enrolments/index.js";
import { createUsersRouter } from "./modules/users/index.js";
import type { PasswordHasher } from "./infra/crypto/password.js";

/**
 * The versioned API surface.
 *
 * Every module contributes exactly one router, and the mounting order below is the
 * only place the URL space is decided. That keeps a route's permission requirements
 * next to its handler (in the module) while making the overall shape reviewable in
 * one screen.
 *
 * Ordering note: the routers are mounted in a fixed sequence and the terminal 404 is
 * installed by `createApp`, so an unmatched path produces a structured error
 * envelope rather than Express's default HTML page.
 */
export interface ApiRouterOptions {
  readonly deps: ModuleDeps;
  readonly passwordHasher: PasswordHasher;
}

export function createApiRouter(options: ApiRouterOptions): Router {
  const { deps, passwordHasher } = options;
  const router = Router();

  // Identity first: its middlewares are consumed by every other module.
  router.use(createAuthRouter(deps, { passwordHasher }));
  router.use(createUsersRouter(deps));

  // Academic structure and the catalogue.
  router.use(createAcademicRouter(deps));
  router.use(createCoursesRouter(deps));
  router.use(createAssignmentsRouter(deps));
  router.use(createEnrolmentsRouter(deps));

  // The two transactional domains.
  router.use(createAttendanceRouter(deps));
  router.use(createAssessmentsRouter(deps));

  // Timetable, class occurrences and attendance monitoring.
  router.use(createTimetableRouter(deps));

  return router;
}
