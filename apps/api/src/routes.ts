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

export interface ApiRouterOptions {
  readonly deps: ModuleDeps;
  readonly passwordHasher: PasswordHasher;
}

export function createApiRouter(options: ApiRouterOptions): Router {
  const { deps, passwordHasher } = options;
  const router = Router();

  router.use(createAuthRouter(deps, { passwordHasher }));
  router.use(createUsersRouter(deps));

  router.use(createAcademicRouter(deps));
  router.use(createCoursesRouter(deps));
  router.use(createAssignmentsRouter(deps));
  router.use(createEnrolmentsRouter(deps));

  router.use(createAttendanceRouter(deps));
  router.use(createAssessmentsRouter(deps));

  router.use(createTimetableRouter(deps));

  return router;
}
