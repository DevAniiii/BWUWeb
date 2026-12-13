
import type { UserRole } from "@ams/contracts";

/**
 * Navigation and route metadata.
 *
 * One definition drives the sidebar, the mobile bottom bar, the "More" sheet and
 * the breadcrumb, so a route cannot be reachable from one surface and missing
 * from another, and the labels cannot drift apart. It is a plain module (no JSX)
 * so both server and client components can read it.
 */

export type NavIconName =
  | "gauge"
  | "clipboard-check"
  | "list-checks"
  | "file-text"
  | "book-open"
  | "megaphone"
  | "bell"
  | "circle-user"
  | "settings"
  | "users"
  | "building"
  | "calendar-range"
  | "layers"
  | "clipboard-list"
  | "history"
  | "graduation-cap";

export interface NavItem {
  readonly href: string;
  readonly label: string;
  /**
   * The icon, by name. See the note in `components/shell/nav-icon.tsx`: a component
   * reference cannot cross the server/client boundary, so the name travels and the
   * component is resolved where it is rendered.
   */
  readonly iconName: NavIconName;
  /** Shown in the "More" sheet; the sidebar shows every group regardless. */
  readonly mobilePrimary?: boolean;
  /** One line of context, used by the "More" sheet and the command search. */
  readonly description: string;
}

export interface NavSection {
  readonly label: string;
  readonly items: readonly NavItem[];
}

export const NAV_SECTIONS: readonly NavSection[] = [
  {
    label: "Overview",
    items: [
      {
        href: "/dashboard",
        label: "Dashboard",
        iconName: "gauge",
        mobilePrimary: true,
        description: "Term context, attendance standing and recent results",
      },
    ],
  },
  {
    label: "Academics",
    items: [
      {
        href: "/attendance",
        label: "Attendance",
        iconName: "clipboard-check",
        mobilePrimary: true,
        description: "Subject-wise and session-wise attendance, with recovery figures",
      },
      {
        href: "/assessments",
        label: "Assessments",
        iconName: "file-text",
        mobilePrimary: true,
        description: "Class tests and assignments, with internal totals",
      },
      {
        href: "/courses",
        label: "Courses",
        iconName: "book-open",
        mobilePrimary: true,
        description: "The offerings you are enrolled in this term",
      },
    ],
  },
  {
    label: "Communication",
    items: [
      {
        href: "/announcements",
        label: "Announcements",
        iconName: "megaphone",
        description: "Notices published to you by the institution",
      },
      {
        href: "/notifications",
        label: "Notifications",
        iconName: "bell",
        description: "Publication, correction and shortage alerts",
      },
    ],
  },
  {
    label: "Account",
    items: [
      {
        href: "/profile",
        label: "Profile",
        iconName: "circle-user",
        description: "Your academic placement and contact details",
      },
      {
        href: "/settings",
        label: "Settings",
        iconName: "settings",
        description: "Password, email, sessions and appearance",
      },
    ],
  },
] as const;

/**
 * Faculty navigation.
 *
 * Ordered by what a faculty member opens first: the classes they teach, then the two
 * repetitive tasks the product exists to make fast (marking attendance and entering
 * marks), then reporting. "Journal" is the audit view restricted to their own actions,
 * which is what answers "did my submission actually save?".
 */
export const FACULTY_NAV_SECTIONS: readonly NavSection[] = [
  {
    label: "Teaching",
    items: [
      {
        href: "/faculty",
        label: "Overview",
        iconName: "gauge",
        mobilePrimary: true,
        description: "Assigned courses, pending attendance and draft assessments",
      },
      {
        href: "/faculty/attendance",
        label: "Mark attendance",
        iconName: "clipboard-check",
        mobilePrimary: true,
        description: "Open a class and record present, absent, late or excused",
      },
      {
        href: "/faculty/marks",
        label: "Enter marks",
        iconName: "clipboard-check",
        mobilePrimary: true,
        description: "CT-1, CT-2 and assignment marks, with draft and publish",
      },
      {
        href: "/faculty/reports",
        label: "Course reports",
        iconName: "clipboard-list",
        mobilePrimary: true,
        description: "Attendance distribution and assessment completion by course",
      },
    ],
  },
  {
    label: "Communication",
    items: [
      {
        href: "/announcements",
        label: "Announcements",
        iconName: "megaphone",
        description: "Notices published to you by the institution",
      },
      {
        href: "/notifications",
        label: "Notifications",
        iconName: "bell",
        description: "Publication, correction and shortage alerts",
      },
    ],
  },
  {
    label: "Account",
    items: [
      {
        href: "/faculty/journal",
        label: "My activity",
        iconName: "history",
        description: "Your own academic changes, from the audit trail",
      },
      {
        href: "/settings",
        label: "Settings",
        iconName: "settings",
        description: "Password, email, sessions and appearance",
      },
    ],
  },
] as const;

/**
 * Administrator navigation.
 *
 * Grouped by the academic model rather than by screen: structure, then delivery, then
 * governance. An administrator thinks in those terms — "the 2025 intake", "this term's
 * offerings", "who changed this mark" — and a flat alphabetical list of thirteen admin
 * screens would not match any of them.
 */
export const ADMIN_NAV_SECTIONS: readonly NavSection[] = [
  {
    label: "Overview",
    items: [
      {
        href: "/admin",
        label: "Overview",
        iconName: "gauge",
        mobilePrimary: true,
        description: "Institution totals, workflow queues and recent activity",
      },
    ],
  },
  {
    label: "People",
    items: [
      {
        href: "/admin/students",
        label: "Students",
        iconName: "graduation-cap",
        mobilePrimary: true,
        description: "Accounts, placement and enrolment numbers",
      },
      {
        href: "/admin/faculty",
        label: "Faculty",
        iconName: "users",
        description: "Teaching accounts and their departments",
      },
    ],
  },
  {
    label: "Academic structure",
    items: [
      {
        href: "/admin/structure",
        label: "Departments and programmes",
        iconName: "building",
        mobilePrimary: true,
        description: "Departments, programmes, batches and sections",
      },
      {
        href: "/admin/terms",
        label: "Academic years",
        iconName: "calendar-range",
        description: "Years, terms and which one is current",
      },
      {
        href: "/admin/courses",
        label: "Courses",
        iconName: "book-open",
        description: "The reusable subject catalogue",
      },
    ],
  },
  {
    label: "Delivery",
    items: [
      {
        href: "/admin/offerings",
        label: "Course offerings",
        iconName: "layers",
        mobilePrimary: true,
        description: "Subjects taught to a section in a term, with instructors",
      },
    ],
  },
  {
    label: "Governance",
    items: [
      {
        href: "/admin/corrections",
        label: "Correction requests",
        iconName: "clipboard-list",
        description: "Requested changes to locked attendance and published marks",
      },
      {
        href: "/admin/announcements",
        label: "Announcements",
        iconName: "megaphone",
        description: "Send a notification or publish an announcement to a department or intake year",
      },
      {
        href: "/admin/audit",
        label: "Audit trail",
        iconName: "history",
        description: "Every academic and administrative change, with its author",
      },
      {
        href: "/admin/settings",
        label: "Institutional settings",
        iconName: "settings",
        description: "Attendance policy, assessment scheme and permissions",
      },
    ],
  },
] as const;

/** Navigation for a role. Unknown roles get the student set, which is the least privileged. */
export function navSectionsForRole(role: UserRole): readonly NavSection[] {
  if (role === "admin") return ADMIN_NAV_SECTIONS;
  if (role === "faculty") return FACULTY_NAV_SECTIONS;
  return NAV_SECTIONS;
}

/** The landing page for a role, used after sign-in and by the root redirect. */
export function homeForRole(role: UserRole): string {
  if (role === "admin") return "/admin";
  if (role === "faculty") return "/faculty";
  return "/dashboard";
}

export const ALL_NAV_ITEMS: readonly NavItem[] = [
  ...NAV_SECTIONS,
  ...FACULTY_NAV_SECTIONS,
  ...ADMIN_NAV_SECTIONS,
].flatMap((section) => section.items);

/** Labels for the breadcrumb, keyed by the first path segment. */
const ROUTE_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  attendance: "Attendance",
  assessments: "Assessments",
  courses: "Courses",
  announcements: "Announcements",
  notifications: "Notifications",
  profile: "Profile",
  settings: "Settings",
  faculty: "Teaching",
  admin: "Administration",
  students: "Students",
  "admin-faculty": "Faculty",
  structure: "Academic structure",
  offerings: "Course offerings",
  audit: "Audit trail",
  journal: "My activity",
  reports: "Reports",
  marks: "Enter marks",
  "change-password": "Change password",
  "sign-in": "Sign in",
  "forgot-password": "Reset your password",
  "reset-password": "Set a new password",
};

export interface Crumb {
  readonly label: string;
  readonly href: string;
}

/**
 * Builds the breadcrumb trail from the pathname. The student portal is two levels
 * deep, so the trail is the current section plus the page it belongs to; the
 * builder still walks every segment so a nested route added later renders
 * correctly instead of silently collapsing.
 */
export function breadcrumbsFor(pathname: string): readonly Crumb[] {
  const segments = pathname.split("/").filter((segment) => segment.length > 0);
  if (segments.length === 0) return [{ label: "Dashboard", href: "/dashboard" }];
  return segments.map((segment, index) => ({
    label: ROUTE_LABELS[segment] ?? segment.replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase()),
    href: `/${segments.slice(0, index + 1).join("/")}`,
  }));
}

/** True when `href` is the current route or an ancestor of it. */
export function isActiveRoute(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
