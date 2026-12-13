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

/**
 * Authorisation middleware.
 *
 * This file implements the *first* of the two authorisation layers described in
 * `docs/architecture/authorization.md`: "may this account attempt this kind of
 * action at all?". The second layer — "…on this specific course offering, student or
 * section?" — lives in the services, because only they have the resource in hand.
 *
 * Both layers are mandatory. A route guarded only by `requirePermission` is
 * vulnerable to the classic broken-access-control bug where any faculty member can
 * read any other faculty member's roster by changing an identifier in the URL. The
 * scope helpers exported here exist so that a service can enforce the second layer
 * in one line and cannot reasonably forget to.
 */

/** Reads the principal, failing closed when `authenticate` was not mounted. */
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
  /**
   * Administrator status is derived from the *permission* `settings:manage` rather
   * than from the role string. An institution that grants that capability to a
   * registrar therefore gets the corresponding administrative scope without a code
   * change, and revoking it immediately removes the scope everywhere.
   */
  function isAdministrator(principal: AuthenticatedPrincipal): boolean {
    return (
      principal.primaryRole === "admin" || hasPermission(principal.permissions, "settings:manage")
    );
  }

  function assertPermission(principal: AuthenticatedPrincipal, ...permissions: Permission[]): void {
    if (!hasPermission(principal.permissions, permissions)) {
      // Naming the missing capability makes a support ticket actionable without
      // disclosing anything about the record that was being requested.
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

    /**
     * Portal-level separation. Used sparingly — only where a whole route tree
     * belongs to one role and a permission check would not express that clearly.
     * Every route that uses this also carries a permission check, so the role is a
     * narrowing on top of a capability rather than a replacement for one.
     */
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

/**
 * Scope guard: the caller must be an active instructor on the offering.
 *
 * Returns silently when the caller is an administrator who *also* holds a
 * read-anything permission, because a registrar investigating a complaint needs to
 * see records they do not teach — but only when that broad capability has been
 * granted on purpose. Being an administrator is not by itself sufficient: the
 * capability must be present, so it can be revoked per account.
 *
 * The assignment lookup is a single indexed query on
 * `faculty_assignments { courseOfferingId: 1, isActive: 1 }`.
 */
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

/**
 * Scope guard: a student operation may only address the caller's own record.
 *
 * `studentUserId` must have been derived from `req.auth.userId` by the caller. This
 * function exists to make that derivation explicit and to fail loudly if a route
 * ever starts accepting the identifier from a query parameter or body.
 */
export function assertOwnStudentRecord(
  principal: AuthenticatedPrincipal,
  studentUserId: string,
): void {
  if (principal.userId !== studentUserId) throw scopeDenied();
}

export type { UserRole };
