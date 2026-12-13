import { describe, expect, it } from "vitest";

import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  PERMISSION_CATALOGUE,
  hasAnyPermission,
  hasPermission,
  isPermission,
  permissionsByGroup,
  resolvePermissions,
} from "./permissions.js";
import { buildPaginationMeta, computePercentage, passwordSchema } from "./primitives.js";
import { API_ERROR_CODES, API_ERROR_STATUS } from "./api.js";

describe("permission catalogue", () => {
  it("describes every permission exactly once", () => {
    const catalogued = PERMISSION_CATALOGUE.map((entry) => entry.key);
    expect(new Set(catalogued).size).toBe(catalogued.length);
    expect(catalogued.sort()).toEqual([...PERMISSIONS].sort());
  });

  it("groups every permission into a declared group", () => {
    const sections = permissionsByGroup();
    const grouped = sections.flatMap((section) => section.permissions.map((p) => p.key));
    expect(grouped.sort()).toEqual([...PERMISSIONS].sort());
  });

  it("rejects permission strings that are not in the catalogue", () => {
    expect(isPermission("attendance:read:self")).toBe(true);
    expect(isPermission("attendance:delete:everything")).toBe(false);
    expect(isPermission("")).toBe(false);
  });
});

describe("resolvePermissions", () => {
  it("returns the role bundle by default", () => {
    expect(resolvePermissions("student").sort()).toEqual(
      [...DEFAULT_ROLE_PERMISSIONS.student].sort(),
    );
  });

  it("grants the entire catalogue to administrators", () => {
    // Deliberately exhaustive: a newly added permission must never be missing
    // from the administrator bundle by oversight.
    expect(resolvePermissions("admin").sort()).toEqual([...PERMISSIONS].sort());
  });

  it("never gives students the ability to modify academic records", () => {
    const student = resolvePermissions("student");
    expect(hasPermission(student, "attendance:record:write")).toBe(false);
    expect(hasPermission(student, "assessment:result:write")).toBe(false);
    expect(hasPermission(student, "user:manage")).toBe(false);
    expect(hasPermission(student, "audit:read")).toBe(false);
  });

  it("lets faculty record attendance and publish results but not manage accounts", () => {
    const faculty = resolvePermissions("faculty");
    expect(hasPermission(faculty, "attendance:record:write")).toBe(true);
    expect(hasPermission(faculty, "assessment:result:publish")).toBe(true);
    expect(hasPermission(faculty, "user:manage")).toBe(false);
    expect(hasPermission(faculty, "settings:manage")).toBe(false);
  });

  it("applies an institutional role override", () => {
    const faculty = resolvePermissions("faculty", [
      ...DEFAULT_ROLE_PERMISSIONS.faculty,
      "audit:read",
    ]);
    expect(hasPermission(faculty, "audit:read")).toBe(true);
  });

  it("applies account-level grants on top of the role bundle", () => {
    const student = resolvePermissions("student", DEFAULT_ROLE_PERMISSIONS.student, {
      granted: ["report:read"],
    });
    expect(hasPermission(student, "report:read")).toBe(true);
  });

  it("lets an account-level revocation win over the role bundle", () => {
    const faculty = resolvePermissions("faculty", DEFAULT_ROLE_PERMISSIONS.faculty, {
      revoked: ["assessment:result:publish"],
    });
    expect(hasPermission(faculty, "assessment:result:publish")).toBe(false);
    expect(hasPermission(faculty, "assessment:result:write")).toBe(true);
  });

  it("ignores unknown permission strings instead of trusting them", () => {
    const student = resolvePermissions("student", DEFAULT_ROLE_PERMISSIONS.student, {
      granted: ["admin:everything", "attendance:read:self"],
    });
    expect(student).not.toContain("admin:everything");
    expect(hasPermission(student, "attendance:read:self")).toBe(true);
  });
});

describe("hasPermission", () => {
  it("returns false for an unknown or empty grant list", () => {
    expect(hasPermission(undefined, "attendance:read:self")).toBe(false);
    expect(hasPermission([], "attendance:read:self")).toBe(false);
  });

  it("requires every permission when given a list", () => {
    const granted = ["report:read", "report:export"];
    expect(hasPermission(granted, ["report:read", "report:export"])).toBe(true);
    expect(hasPermission(granted, ["report:read", "audit:read"])).toBe(false);
  });

  it("accepts any of a list for hasAnyPermission", () => {
    expect(hasAnyPermission(["report:read"], ["audit:read", "report:read"])).toBe(true);
    expect(hasAnyPermission(["report:read"], ["audit:read", "job:manage"])).toBe(false);
  });
});

describe("buildPaginationMeta", () => {
  it("reports a single empty page rather than an undefined range", () => {
    expect(buildPaginationMeta(1, 25, 0)).toEqual({
      page: 1,
      pageSize: 25,
      total: 0,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: false,
    });
  });

  it("computes page boundaries from the total", () => {
    expect(buildPaginationMeta(2, 25, 130)).toMatchObject({
      totalPages: 6,
      hasNextPage: true,
      hasPreviousPage: true,
    });
    expect(buildPaginationMeta(6, 25, 130)).toMatchObject({
      hasNextPage: false,
      hasPreviousPage: true,
    });
  });
});

describe("computePercentage", () => {
  it("returns null rather than zero for an empty denominator", () => {
    expect(computePercentage(0, 0)).toBeNull();
  });

  it("rounds to the requested precision", () => {
    expect(computePercentage(2, 3)).toBe(66.7);
    expect(computePercentage(2, 3, 0)).toBe(67);
  });
});

describe("passwordSchema", () => {
  it("accepts a strong password", () => {
    expect(passwordSchema.safeParse("Tundra-Lantern-71").success).toBe(true);
  });

  it("rejects short, unvaried and common passwords", () => {
    expect(passwordSchema.safeParse("Short-1A").success).toBe(false);
    expect(passwordSchema.safeParse("alllowercaseletters").success).toBe(false);
    expect(passwordSchema.safeParse("ALLUPPERCASELETTERS").success).toBe(false);
    expect(passwordSchema.safeParse("NoDigitsInThisOne").success).toBe(false);
    expect(passwordSchema.safeParse("Password1234").success).toBe(false);
  });
});

describe("api error catalogue", () => {
  it("assigns an HTTP status to every code", () => {
    for (const code of API_ERROR_CODES) {
      const status = API_ERROR_STATUS[code];
      expect(status).toBeGreaterThanOrEqual(400);
      expect(status).toBeLessThan(600);
    }
  });
});
