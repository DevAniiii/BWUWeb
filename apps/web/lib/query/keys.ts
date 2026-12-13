import type {
  AttendanceHistoryFilters,
  AnnouncementFilters,
  NotificationFilters,
} from "../api/endpoints";

/**
 * Query key factory.
 *
 * Keys are *structured and hierarchical* rather than flat strings, which is what
 * makes invalidation expressible at the granularity the mutation actually
 * affects:
 *
 *   `invalidateQueries({ queryKey: queryKeys.attendance.root })`
 *
 * invalidates the summary, every history page and every subject detail at once,
 * because TanStack Query matches keys by prefix. Invalidating `["attendance"]`
 * after an attendance correction is correct and cheap; invalidating everything
 * is neither. The literal arrays are `as const` so a key is a readonly tuple and
 * cannot be mutated in place by accident.
 *
 * The `…root` entries exist to be used as prefixes and should not be used as
 * query keys themselves.
 */
export const queryKeys = {
  session: ["session"] as const,
  account: ["me", "account"] as const,
  accountSessions: ["me", "sessions"] as const,

  dashboard: {
    root: ["dashboard"] as const,
    student: (termId?: string) => ["dashboard", "student", termId ?? "current"] as const,
  },

  attendance: {
    root: ["attendance"] as const,
    summary: (termId?: string) => ["attendance", "summary", termId ?? "current"] as const,
    history: (filters: AttendanceHistoryFilters) =>
      [
        "attendance",
        "history",
        {
          courseOfferingId: filters.courseOfferingId ?? null,
          from: filters.from ?? null,
          to: filters.to ?? null,
          status: filters.status ?? null,
          includeCancelled: filters.includeCancelled ?? true,
          sortBy: filters.sortBy ?? "date",
          sortDir: filters.sortDir ?? "desc",
          page: filters.page ?? 1,
          pageSize: filters.pageSize ?? 25,
        },
      ] as const,
    subject: (offeringId: string) => ["attendance", "subject", offeringId] as const,
  },

  assessments: {
    root: ["assessments"] as const,
    student: (params: { termId?: string | undefined; courseOfferingId?: string | undefined } = {}) =>
      [
        "assessments",
        "student",
        params.termId ?? "current",
        params.courseOfferingId ?? "all",
      ] as const,
    offering: (offeringId: string) => ["assessments", "offering", offeringId] as const,
  },

  courses: {
    root: ["courses"] as const,
    enrolled: (termId?: string) => ["courses", "enrolled", termId ?? "current"] as const,
  },

  announcements: {
    root: ["announcements"] as const,
    list: (filters: AnnouncementFilters) =>
      [
        "announcements",
        "list",
        {
          sortBy: filters.sortBy ?? "publishedAt",
          sortDir: filters.sortDir ?? "desc",
          includeExpired: filters.includeExpired ?? false,
          page: filters.page ?? 1,
          pageSize: filters.pageSize ?? 20,
        },
      ] as const,
  },

  notifications: {
    root: ["notifications"] as const,
    list: (filters: NotificationFilters) =>
      [
        "notifications",
        "list",
        {
          unreadOnly: filters.unreadOnly ?? false,
          type: filters.type ?? null,
          sortBy: filters.sortBy ?? "createdAt",
          page: filters.page ?? 1,
          pageSize: filters.pageSize ?? 25,
        },
      ] as const,
    unread: ["notifications", "unread"] as const,
  },
} as const;
