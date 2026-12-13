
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
