import type { RequestHandler } from "express";

import {
  hasAnyPermission,
  hasPermission,
  type Permission,
  type UserRole,
} from "@ams/contracts";

import { permissionDenied, scopeDenied, unauthenticated } from "../../infra/errors/app-error.js";
import type { AuthenticatedPrincipal } from "../../types/express.js";
import type { Deps } from "../module-deps.js";


export function requirePrincipal(request: { auth?: AuthenticatedPrincipal }): AuthenticatedPrincipal {
  if (!request.auth) throw unauthenticated();
  return request.auth;
}

export function createAuthorizationMiddleware(): {
  requirePermission: (...permissions: Permission[]) => RequestHandler;
  requireAnyPermission: (...permissions: Permission[]) => RequestHandler;
  requireRole: (...roles: string[]) => RequestHandler;
  assertPermission: (principal: AuthenticatedPrincipal, ...permissions: Permission[]) => void;
  assertAnyPermission: (principal: AuthenticatedPrincipal, ...permissions: Permission[]) => void;
  isAdministrator: (principal: AuthenticatedPrincipal) => boolean;
} {
  function isAdministrator(principal: AuthenticatedPrincipal): boolean {
    return (
      principal.primaryRole === "admin" || hasPermission(principal.permissions, "settings:manage")
    );
  }

  function assertPermission(principal: AuthenticatedPrincipal, ...permissions: Permission[]): void {
    if (!hasPermission(principal.permissions, permissions)) {
      throw permissionDenied(permissions.join(", "));
    }
  }

  function assertAnyPermission(
    principal: AuthenticatedPrincipal,
    ...permissions: Permission[]
  ): void {
    if (!hasAnyPermission(principal.permissions, permissions)) {
      throw permissionDenied(permissions.join(" or "));
    }
  }

  return {
    isAdministrator,
    assertPermission,
    assertAnyPermission,

    requirePermission(...permissions) {
      return (request, _response, next) => {
        try {
          assertPermission(requirePrincipal(request), ...permissions);
          next();
        } catch (error) {
          next(error);
        }
      };
    },

    requireAnyPermission(...permissions) {
      return (request, _response, next) => {
        try {
          assertAnyPermission(requirePrincipal(request), ...permissions);
          next();
        } catch (error) {
          next(error);
        }
      };
    },

    requireRole(...roles) {
      return (request, _response, next) => {
        try {
          const principal = requirePrincipal(request);
          if (!roles.includes(principal.primaryRole)) {
            throw permissionDenied(`this area is restricted to ${roles.join(", ")}`);
          }
          next();
        } catch (error) {
          next(error);
        }
      };
    },
  };
}

export async function assertInstructorScope(
  deps: Deps,
  principal: AuthenticatedPrincipal,
  courseOfferingId: string,
  options: { allowAnyPermission?: Permission } = {},
): Promise<void> {
  if (
    options.allowAnyPermission &&
    hasPermission(principal.permissions, options.allowAnyPermission) &&
    (principal.primaryRole === "admin" || hasPermission(principal.permissions, "settings:manage"))
  ) {
    return;
  }

  const { FacultyAssignmentModel } = await import("../assignments/faculty-assignment.model.js");
  const assignment = await FacultyAssignmentModel.exists({
    courseOfferingId,
    facultyUserId: principal.userId,
    isActive: true,
  });

  if (!assignment) throw scopeDenied();
}

export function assertOwnStudentRecord(
  principal: AuthenticatedPrincipal,
  studentUserId: string,
): void {
  if (principal.userId !== studentUserId) throw scopeDenied();
}

export type { UserRole };
