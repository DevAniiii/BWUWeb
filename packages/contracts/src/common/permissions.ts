import { z } from "zod";

import type { UserRole } from "./enums.js";


export const PERMISSIONS = [
  "academic:structure:read",
  "academic:structure:manage",
  "course:read",
  "course:manage",
  "offering:read",
  "offering:manage",
  "timetable:read",
  "timetable:manage",
  "assignment:read",
  "assignment:manage",
  "enrolment:read",
  "enrolment:manage",
  "attendance:read:self",
  "attendance:read:any",
  "attendance:session:create",
  "attendance:session:cancel",
  "attendance:record:write",
  "attendance:record:correct",
  "attendance:export",
  "assessment:read:self",
  "assessment:read:any",
  "assessment:define",
  "assessment:result:write",
  "assessment:result:publish",
  "assessment:result:unpublish",
  "assessment:result:correct",
  "assessment:export",
  "announcement:read",
  "announcement:manage",
  "user:read",
  "user:manage",
  "user:import",
  "report:read",
  "report:export",
  "correction:request",
  "correction:review",
  "audit:read",
  "settings:read",
  "settings:manage",
  "permission:manage",
  "job:read",
  "job:manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const PERMISSION_GROUPS = [
  "Academic structure",
  "Courses",
  "Timetable",
  "Attendance",
  "Internal assessment",
  "Communication",
  "Accounts",
  "Reporting",
  "Governance",
  "Operations",
] as const;
export type PermissionGroup = (typeof PERMISSION_GROUPS)[number];

export interface PermissionDescriptor {
  readonly key: Permission;
  readonly group: PermissionGroup;
  readonly label: string;
  readonly description: string;
}

export const PERMISSION_CATALOGUE: readonly PermissionDescriptor[] = [
  {
    key: "academic:structure:read",
    group: "Academic structure",
    label: "View academic structure",
    description: "Read departments, programmes, batches, sections, academic years and terms.",
  },
  {
    key: "academic:structure:manage",
    group: "Academic structure",
    label: "Manage academic structure",
    description: "Create, edit and archive departments, programmes, batches, sections, years and terms.",
  },
  {
    key: "timetable:read",
    group: "Timetable",
    label: "View timetables",
    description: "Read weekly class schedules, class occurrences and the academic calendar.",
  },
  {
    key: "timetable:manage",
    group: "Timetable",
    label: "Manage timetables",
    description:
      "Create and edit class schedules, cancel or reschedule individual classes, set holidays, and run attendance monitoring.",
  },
  {
    key: "course:read",
    group: "Courses",
    label: "View course catalogue",
    description: "Read course definitions and their credit structure.",
  },
  {
    key: "course:manage",
    group: "Courses",
    label: "Manage course catalogue",
    description: "Create, edit and archive course definitions.",
  },
  {
    key: "offering:read",
    group: "Courses",
    label: "View course offerings",
    description: "Read term-specific offerings, their sections and teaching scheme.",
  },
  {
    key: "offering:manage",
    group: "Courses",
    label: "Manage course offerings",
    description: "Create, edit and archive course offerings for an academic term.",
  },
  {
    key: "assignment:read",
    group: "Courses",
    label: "View faculty assignments",
    description: "Read which faculty member teaches which course offering.",
  },
  {
    key: "assignment:manage",
    group: "Courses",
    label: "Manage faculty assignments",
    description: "Assign or remove faculty members from course offerings.",
  },
  {
    key: "enrolment:read",
    group: "Courses",
    label: "View enrolments",
    description: "Read student rosters and enrolment records.",
  },
  {
    key: "enrolment:manage",
    group: "Courses",
    label: "Manage enrolments",
    description: "Enrol or drop students on course offerings.",
  },
  {
    key: "attendance:read:self",
    group: "Attendance",
    label: "View own attendance",
    description: "Read your own attendance summary, history and subject breakdown.",
  },
  {
    key: "attendance:read:any",
    group: "Attendance",
    label: "View any attendance",
    description: "Read attendance for course offerings you are authorised for.",
  },
  {
    key: "attendance:session:create",
    group: "Attendance",
    label: "Create attendance sessions",
    description: "Open a class session and record the roster against it.",
  },
  {
    key: "attendance:session:cancel",
    group: "Attendance",
    label: "Cancel class sessions",
    description: "Mark a class as cancelled so it no longer counts for any student.",
  },
  {
    key: "attendance:record:write",
    group: "Attendance",
    label: "Record attendance",
    description: "Mark present, absent, late or excused for enrolled students.",
  },
  {
    key: "attendance:record:correct",
    group: "Attendance",
    label: "Correct attendance",
    description: "Amend submitted attendance after the class has been held.",
  },
  {
    key: "attendance:export",
    group: "Attendance",
    label: "Export attendance",
    description: "Download attendance registers and summaries as CSV.",
  },
  {
    key: "assessment:read:self",
    group: "Internal assessment",
    label: "View own results",
    description: "Read your own published CT-1, CT-2 and assignment marks.",
  },
  {
    key: "assessment:read:any",
    group: "Internal assessment",
    label: "View any results",
    description: "Read assessment definitions and results for authorised offerings.",
  },
  {
    key: "assessment:define",
    group: "Internal assessment",
    label: "Define assessments",
    description: "Create CT-1, CT-2 and assignment definitions with maximum marks.",
  },
  {
    key: "assessment:result:write",
    group: "Internal assessment",
    label: "Enter marks",
    description: "Record or update marks as drafts for an assessment.",
  },
  {
    key: "assessment:result:publish",
    group: "Internal assessment",
    label: "Publish results",
    description: "Publish an assessment so students can see their own marks.",
  },
  {
    key: "assessment:result:unpublish",
    group: "Internal assessment",
    label: "Withdraw published results",
    description: "Return a published assessment to draft after a publication error.",
  },
  {
    key: "assessment:result:correct",
    group: "Internal assessment",
    label: "Correct published marks",
    description: "Amend a mark after publication while retaining correction history.",
  },
  {
    key: "assessment:export",
    group: "Internal assessment",
    label: "Export marks",
    description: "Download assessment marks and internal totals as CSV.",
  },
  {
    key: "announcement:read",
    group: "Communication",
    label: "Read announcements",
    description: "Read announcements addressed to your role or academic scope.",
  },
  {
    key: "announcement:manage",
    group: "Communication",
    label: "Manage announcements",
    description: "Draft, publish, archive and target academic announcements.",
  },
  {
    key: "user:read",
    group: "Accounts",
    label: "View accounts",
    description: "Read student and faculty account records within scope.",
  },
  {
    key: "user:manage",
    group: "Accounts",
    label: "Manage accounts",
    description: "Create, edit, suspend and reactivate student and faculty accounts.",
  },
  {
    key: "user:import",
    group: "Accounts",
    label: "Import accounts in bulk",
    description: "Validate and commit CSV imports of accounts and enrolments.",
  },
  {
    key: "report:read",
    group: "Reporting",
    label: "View academic reports",
    description: "Read course-level attendance and assessment summaries.",
  },
  {
    key: "report:export",
    group: "Reporting",
    label: "Export academic reports",
    description: "Download academic reports for institutional record keeping.",
  },
  {
    key: "correction:request",
    group: "Reporting",
    label: "Request corrections",
    description: "Raise a correction request for a locked attendance or marks record.",
  },
  {
    key: "correction:review",
    group: "Governance",
    label: "Review correction requests",
    description: "Approve or reject requested corrections to locked academic records.",
  },
  {
    key: "audit:read",
    group: "Governance",
    label: "Read audit trail",
    description: "Search the append-only audit log of academic and administrative changes.",
  },
  {
    key: "settings:read",
    group: "Governance",
    label: "View institutional settings",
    description: "Read attendance policy, assessment scheme and institutional configuration.",
  },
  {
    key: "settings:manage",
    group: "Governance",
    label: "Manage institutional settings",
    description: "Change attendance requirements, assessment rules and institutional configuration.",
  },
  {
    key: "permission:manage",
    group: "Governance",
    label: "Manage permissions",
    description: "Change the permission bundle granted to each role.",
  },
  {
    key: "job:read",
    group: "Operations",
    label: "View background jobs",
    description: "Read the status and failure detail of background processing jobs.",
  },
  {
    key: "job:manage",
    group: "Operations",
    label: "Manage background jobs",
    description: "Retry, cancel or purge background processing jobs.",
  },
];

const PERMISSION_SET = new Set<string>(PERMISSIONS);

export function isPermission(value: string): value is Permission {
  return PERMISSION_SET.has(value);
}

export const permissionSchema = z.enum(PERMISSIONS);

export const permissionsSchema = z.array(permissionSchema).max(PERMISSIONS.length);

export const permissionOverridesSchema = z
  .object({
    granted: z.array(permissionSchema).max(PERMISSIONS.length).default([]),
    revoked: z.array(permissionSchema).max(PERMISSIONS.length).default([]),
  })
  .refine(
    (value) => value.granted.every((key) => !value.revoked.includes(key)),
    { message: "A permission cannot be both granted and revoked" },
  );

export const rolePermissionMatrixSchema = z.record(
  z.enum(["student", "faculty", "admin"]),
  z.array(permissionSchema).max(PERMISSIONS.length),
);

export const DEFAULT_ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  student: [
    "academic:structure:read",
    "course:read",
    "offering:read",
    "attendance:read:self",
    "assessment:read:self",
    "announcement:read",
    "timetable:read",
    "settings:read",
  ],
  faculty: [
    "academic:structure:read",
    "course:read",
    "offering:read",
    "assignment:read",
    "enrolment:read",
    "attendance:read:any",
    "timetable:read",
    "attendance:session:create",
    "attendance:session:cancel",
    "attendance:record:write",
    "attendance:record:correct",
    "attendance:export",
    "assessment:read:any",
    "assessment:define",
    "assessment:result:write",
    "assessment:result:publish",
    "assessment:export",
    "announcement:read",
    "announcement:manage",
    "user:read",
    "report:read",
    "report:export",
    "correction:request",
    "settings:read",
  ],
  admin: PERMISSIONS,
};

export interface PermissionOverrides {
  readonly granted?: readonly string[];
  readonly revoked?: readonly string[];
}

export function resolvePermissions(
  role: UserRole,
  roleBundle: readonly string[] = DEFAULT_ROLE_PERMISSIONS[role],
  overrides: PermissionOverrides = {},
): Permission[] {
  const effective = new Set<string>(roleBundle.filter(isPermission));
  for (const key of overrides.granted ?? []) {
    if (isPermission(key)) effective.add(key);
  }
  for (const key of overrides.revoked ?? []) {
    effective.delete(key);
  }
  return [...effective] as Permission[];
}

export function hasPermission(
  granted: readonly string[] | undefined,
  required: Permission | readonly Permission[],
): boolean {
  if (!granted || granted.length === 0) return false;
  const set = granted instanceof Set ? granted : new Set(granted);
  if (Array.isArray(required)) {
    return required.every((key) => set.has(key));
  }
  return set.has(required as string);
}

export function hasAnyPermission(
  granted: readonly string[] | undefined,
  required: readonly Permission[],
): boolean {
  if (!granted || granted.length === 0) return false;
  const set = new Set(granted);
  return required.some((key) => set.has(key));
}

export function permissionsByGroup(
  keys: readonly Permission[] = PERMISSIONS,
): ReadonlyArray<{ group: PermissionGroup; permissions: PermissionDescriptor[] }> {
  const wanted = new Set<string>(keys);
  return PERMISSION_GROUPS.map((group) => ({
    group,
    permissions: PERMISSION_CATALOGUE.filter((entry) => entry.group === group && wanted.has(entry.key)),
  })).filter((section) => section.permissions.length > 0);
}
