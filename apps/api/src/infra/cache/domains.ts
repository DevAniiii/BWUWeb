/**
 * Cache groups and domains.
 *
 * Invalidation is expressed with two levels of version counter rather than
 * wildcard key deletion, because `KEYS`/`SCAN` on a shared keyspace blocks Redis
 * for every other client. A version bump is a single `INCR` and makes every
 * previously written key under that version unreachable immediately; the old keys
 * then disappear on their own when their TTL expires.
 *
 *   group  — a coarse invalidation scope such as `attendance`. Bumped when a
 *            change affects every cached entry in the scope, e.g. the institution
 *            attendance policy is edited.
 *   domain — a precise scope such as `summary:student:<id>` or
 *            `dashboard:faculty:<id>`. Bumped when one entity changes, which is
 *            the common case and touches only the entries that are actually stale.
 *
 * Every key also carries a hash tag so that, if Redis Cluster is adopted later,
 * a group's version keys and value keys land in the same slot and remain mutually
 * consistent.
 */

export const CACHE_GROUPS = {
  academicStructure: "structure",
  attendance: "attendance",
  assessments: "assessments",
  announcements: "announcements",
  notifications: "notifications",
  dashboards: "dashboards",
  reports: "reports",
  settings: "settings",
  users: "users",
} as const;

export type CacheGroup = (typeof CACHE_GROUPS)[keyof typeof CACHE_GROUPS];

/** Domains within the attendance group. */
export const attendanceDomains = {
  summaryForStudent: (studentId: string): string => `summary:student:${studentId}`,
  historyForStudent: (studentId: string): string => `history:student:${studentId}`,
  sessionsForOffering: (offeringId: string): string => `sessions:offering:${offeringId}`,
  reportForOffering: (offeringId: string): string => `report:offering:${offeringId}`,
  shortageScan: (scopeKey: string): string => `shortage:${scopeKey}`,
};

export const assessmentDomains = {
  studentView: (studentId: string): string => `student:${studentId}`,
  gridForAssessment: (assessmentId: string): string => `grid:${assessmentId}`,
  listForOffering: (offeringId: string): string => `list:offering:${offeringId}`,
  reportForOffering: (offeringId: string): string => `report:offering:${offeringId}`,
};

export const dashboardDomains = {
  student: (userId: string): string => `student:${userId}`,
  faculty: (userId: string): string => `faculty:${userId}`,
  administrator: "administrator",
};

export const userDomains = {
  session: (userId: string): string => `session:${userId}`,
  permissions: (userId: string): string => `permissions:${userId}`,
  roster: (offeringId: string): string => `roster:${offeringId}`,
};

export const notificationDomains = {
  unreadForUser: (userId: string): string => `unread:${userId}`,
};

export const structureDomains = {
  tree: "tree",
  departments: "departments",
  programmes: "programmes",
  terms: "terms",
};

export const settingsDomains = {
  institutional: "institutional",
  attendancePolicies: "attendance-policies",
  assessmentSchemes: "assessment-schemes",
};

/**
 * What a mutation must invalidate.
 *
 * Declaring the blast radius next to the mutation — rather than remembering to
 * call the right invalidation helper from the service — is what keeps cached data
 * honest. Services return an `InvalidationPlan`, and the request layer applies it
 * after the database has committed.
 */
export interface InvalidationPlan {
  readonly groups?: readonly CacheGroup[];
  readonly domains?: ReadonlyArray<{ group: CacheGroup; domain: string }>;
}

export function mergeInvalidationPlans(
  ...plans: ReadonlyArray<InvalidationPlan | undefined | null>
): InvalidationPlan {
  const groups = new Set<CacheGroup>();
  const domains = new Map<string, { group: CacheGroup; domain: string }>();
  for (const plan of plans) {
    if (!plan) continue;
    for (const group of plan.groups ?? []) groups.add(group);
    for (const entry of plan.domains ?? []) domains.set(`${entry.group}::${entry.domain}`, entry);
  }
  return { groups: [...groups], domains: [...domains.values()] };
}
