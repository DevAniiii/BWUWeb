import { Router } from "express";

import {
  buildPaginationMeta,
  createFacultyRequestSchema,
  createStudentRequestSchema,
  listAccountsQuerySchema,
  listFacultyQuerySchema,
  listStudentsQuerySchema,
  resetAccountPasswordRequestSchema,
  updateAccountPermissionsRequestSchema,
  updateAccountStatusRequestSchema,
  updateFacultyRequestSchema,
  updateStudentRequestSchema,
} from "@ams/contracts";

import type { Deps } from "../module-deps.js";
import { principalOf } from "../module-deps.js";
import { bodyOf, idParamSchema, queryOf, validateBody, validateParams, validateQuery } from "../../infra/http/validate.js";
import { sendCreated, sendPaginated, sendSuccess } from "../../infra/http/respond.js";
import { createUsersService } from "./users.service.js";
import { toAccountDto, toFacultyProfileDto, toStudentProfileDto } from "./user.serialiser.js";
import type { PrincipalSnapshot } from "./users.service.js";

export function createUsersRouter(deps: Deps): Router {
  const router = Router();
  const users = createUsersService(deps);

  function accountOf(snapshot: PrincipalSnapshot) {
    return toAccountDto(snapshot.user, {
      studentProfile: snapshot.studentProfile,
      facultyProfile: snapshot.facultyProfile,
      permissions: snapshot.permissions,
    });
  }

  async function reloadAccount(userId: string) {
    const snapshot = await users.loadPrincipal(userId);
    if (!snapshot) throw new Error("Account disappeared after a successful write");
    return accountOf(snapshot);
  }


  router.get(
    "/admin/students",
    deps.authenticate,
    deps.requirePermission("user:read"),
    validateQuery(listStudentsQuerySchema),
    (request, response, next) => {
      void (async () => {
        try {
          const query = queryOf<ReturnType<typeof listStudentsQuerySchema.parse>>(request);
          const result = await users.listStudents(query);
          sendPaginated(
            response,
            result.items.map((item) => toStudentProfileDto(item)),
            buildPaginationMeta(query.page, query.pageSize, result.total),
          );
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/admin/students",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("user:manage"),
    deps.idempotency,
    validateBody(createStudentRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const input = bodyOf<ReturnType<typeof createStudentRequestSchema.parse>>(request);
          const created = await users.createStudent(input, principalOf(request).userId);
          const snapshot = await users.loadPrincipal(String(created.user._id));
          sendCreated(response, {
            account: snapshot ? accountOf(snapshot) : null,
            temporaryPassword: created.temporaryPassword,
          });
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/admin/students/:id",
    deps.authenticate,
    deps.requirePermission("user:read"),
    validateParams(idParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const snapshot = await users.loadPrincipal(id);
          if (!snapshot) {
            sendSuccess(response, { student: null });
            return;
          }
          sendSuccess(response, { account: accountOf(snapshot), student: snapshot.studentProfile ? toStudentProfileDto(snapshot.studentProfile) : null });
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.patch(
    "/admin/students/:id",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("user:manage"),
    validateParams(idParamSchema),
    validateBody(updateStudentRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const input = bodyOf<ReturnType<typeof updateStudentRequestSchema.parse>>(request);
          const updated = await users.updateStudent(id, input, principalOf(request).userId);
          sendSuccess(response, toStudentProfileDto(updated));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/admin/students/:id/reset-password",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("user:manage"),
    validateParams(idParamSchema),
    validateBody(resetAccountPasswordRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const input = bodyOf<{ newPassword?: string; requirePasswordChange: boolean }>(request);
          const outcome = await users.resetPasswordByAdmin(id, input, principalOf(request).userId);
          sendSuccess(response, { temporaryPassword: outcome.temporaryPassword });
        } catch (error) {
          next(error);
        }
      })();
    },
  );


  router.get(
    "/admin/faculty",
    deps.authenticate,
    deps.requirePermission("user:read"),
    validateQuery(listFacultyQuerySchema),
    (request, response, next) => {
      void (async () => {
        try {
          const query = queryOf<ReturnType<typeof listFacultyQuerySchema.parse>>(request);
          const result = await users.listFaculty(query);
          sendPaginated(
            response,
            result.items.map((item) => toFacultyProfileDto(item)),
            buildPaginationMeta(query.page, query.pageSize, result.total),
          );
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/admin/faculty",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("user:manage"),
    deps.idempotency,
    validateBody(createFacultyRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const input = bodyOf<ReturnType<typeof createFacultyRequestSchema.parse>>(request);
          const created = await users.createFaculty(input, principalOf(request).userId);
          const snapshot = await users.loadPrincipal(String(created.user._id));
          sendCreated(response, {
            account: snapshot ? accountOf(snapshot) : null,
            temporaryPassword: created.temporaryPassword,
          });
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/admin/faculty/:id",
    deps.authenticate,
    deps.requirePermission("user:read"),
    validateParams(idParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const snapshot = await users.loadPrincipal(id);
          if (!snapshot) {
            sendSuccess(response, { faculty: null });
            return;
          }
          sendSuccess(response, {
            account: accountOf(snapshot),
            faculty: snapshot.facultyProfile ? toFacultyProfileDto(snapshot.facultyProfile) : null,
          });
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.patch(
    "/admin/faculty/:id",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("user:manage"),
    validateParams(idParamSchema),
    validateBody(updateFacultyRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const input = bodyOf<ReturnType<typeof updateFacultyRequestSchema.parse>>(request);
          const updated = await users.updateFaculty(id, input, principalOf(request).userId);
          sendSuccess(response, toFacultyProfileDto(updated));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/admin/faculty/:id/reset-password",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("user:manage"),
    validateParams(idParamSchema),
    validateBody(resetAccountPasswordRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const input = bodyOf<{ newPassword?: string; requirePasswordChange: boolean }>(request);
          const outcome = await users.resetPasswordByAdmin(id, input, principalOf(request).userId);
          sendSuccess(response, { temporaryPassword: outcome.temporaryPassword });
        } catch (error) {
          next(error);
        }
      })();
    },
  );


  router.get(
    "/admin/accounts",
    deps.authenticate,
    deps.requirePermission("user:read"),
    validateQuery(listAccountsQuerySchema),
    (request, response, next) => {
      void (async () => {
        try {
          const query = queryOf<ReturnType<typeof listAccountsQuerySchema.parse>>(request);
          const result = await users.listAccounts(query);
          sendPaginated(
            response,
            result.items.map((item) => accountOf(item)),
            buildPaginationMeta(query.page, query.pageSize, result.total),
          );
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.patch(
    "/admin/accounts/:id/status",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("user:manage"),
    validateParams(idParamSchema),
    validateBody(updateAccountStatusRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const input = bodyOf<{ status: string; reason?: string }>(request);
          await users.updateAccountStatus(id, input, principalOf(request).userId);
          sendSuccess(response, await reloadAccount(id));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.patch(
    "/admin/accounts/:id/permissions",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("permission:manage"),
    validateParams(idParamSchema),
    validateBody(updateAccountPermissionsRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const input = bodyOf<{ granted?: string[]; revoked?: string[] }>(request);
          await users.updateAccountPermissions(id, input, principalOf(request).userId);
          sendSuccess(response, await reloadAccount(id));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  return router;
}
