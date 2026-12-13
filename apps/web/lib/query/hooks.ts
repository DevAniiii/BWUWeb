"use client";

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import type {
  AccountDto,
  AnnouncementDto,
  AttendanceHistoryEntry,
  AttendanceSummary,
  AuthSessionDto,
  CourseOfferingDto,
  NotificationDto,
  NotificationUnreadCount,
  SessionResponse,
  StudentAssessmentsResponse,
  StudentDashboard,
  SubjectAttendanceDetail,
  AssessmentDefinitionDto,
  AttendanceSessionDetail,
  CourseAssessmentReport,
  CourseAttendanceReport,
  CreateAssessmentRequest,
  FacultyDashboard,
  MarksGrid,
  OfferingRoster,
  PublishAssessmentRequest,
  PublishAssessmentResponse,
  SaveAssessmentResultsRequest,
  SaveAssessmentResultsResponse,
  SaveAttendanceRequest,
  AdminDashboard,
  StudentProfileDto,
  FacultyProfileDto,
  AcademicStructureTree,
  AuditLogDto,
  InstitutionalSettingsDto,
  BroadcastTarget,
  BroadcastPreview,
  BroadcastNotificationRequest,
  BroadcastNotificationResponse,
  CreateAnnouncementRequest,
  FacultyMonitoring,
} from "@ams/contracts";
import { toast } from "@ams/ui";

import { ApiError } from "../api/client";
import { announcementsApi, assessmentsApi, attendanceApi, authApi, coursesApi, dashboardApi, facultyApi, meApi, notificationsApi, type AnnouncementFilters, type AnnouncementFilters as AnnouncementFilterInput, type AttendanceHistoryFilters, type ChangeEmailBody, type LoginBody, type NotificationFilters, type Paginated, type ResetPasswordBody, type UpdateOwnProfileBody, adminApi, adminWriteApi, communicationApi } from "../api/endpoints";
import { queryKeys } from "./keys";

/**
 * The student portal's server-state layer.
 *
 * Every hook is a thin binding: the DTO types come from `@ams/contracts`, the
 * request comes from `lib/api/endpoints.ts`, and the only logic here is caching
 * policy and invalidation. Nothing computes an academic figure — attendance
 * arithmetic and internal totals are the API's, and any client-side *preview*
 * uses `@ams/domain`, never a re-implementation.
 *
 * ## Invalidation
 *
 * Each mutation invalidates the narrowest set of keys whose data it can have
 * changed, by prefix:
 *
 * | Mutation                     | Invalidates                                   |
 * | ---------------------------- | --------------------------------------------- |
 * | profile / email change       | `me` (account + sessions) and `session`        |
 * | announcement read receipt    | `announcements`, and the dashboard that embeds them |
 * | notification read receipt    | `notifications` (list + unread count) and the dashboard |
 * | password change, revoke all  | the whole cache — the identity itself changed   |
 */

/** The unread badge is polled rather than pushed: the brief forbids WebSockets. */
export const UNREAD_POLL_INTERVAL_MS = 60_000;

/**
 * Keys for the faculty queries. Kept beside the student keys so a mutation that affects
 * both (an attendance submission changes the offering's report *and* the students'
 * dashboards) can invalidate them together.
 */
const facultyKeys = {
  dashboard: () => ["faculty", "dashboard"] as const,
  roster: (offeringId: string) => ["faculty", "roster", offeringId] as const,
  session: (sessionId: string) => ["faculty", "session", sessionId] as const,
  assessments: (filters: Record<string, unknown>) => ["faculty", "assessments", filters] as const,
  marksGrid: (assessmentId: string) => ["faculty", "marks", assessmentId] as const,
  attendanceReport: (offeringId: string) => ["faculty", "report", "attendance", offeringId] as const,
  assessmentReport: (offeringId: string) => ["faculty", "report", "assessment", offeringId] as const,
};

// ————————————————————————————— Session —————————————————————————————

/**
 * The signed-in principal, permissions and CSRF token.
 *
 * The authenticated shell reads this on the server and passes it in as
 * `initialData`, so the first paint has the user and the client does not issue a
 * duplicate request.
 */
export function useSession(options: { initialData?: SessionResponse } = {}): UseQueryResult<SessionResponse, Error> {
  return useQuery({
    queryKey: queryKeys.session,
    queryFn: ({ signal }) => authApi.session({ signal }),
    ...(options.initialData ? { initialData: options.initialData } : {}),
  });
}

export function useLogin(): UseMutationResult<SessionResponse, Error, LoginBody> {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: (body: LoginBody) => authApi.login(body),
    onSuccess: (session) => {
      queryClient.setQueryData(queryKeys.session, session);
      // A previous account's cached data must never be visible to this one.
      void queryClient.invalidateQueries();
      router.replace(session.user.mustChangePassword ? "/change-password" : "/dashboard");
    },
  });
}

export function useLogout(): UseMutationResult<{ success: true }, Error, void> {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: () => authApi.logout(),
    onSuccess: () => {
      queryClient.clear();
      router.replace("/sign-in");
    },
  });
}

/**
 * Forced and voluntary password change share this hook. The API rotates the
 * session and re-issues both cookies, so the returned payload replaces the cached
 * one — including `mustChangePassword`, which is what releases the shell.
 */
export function useChangePassword(): UseMutationResult<
  SessionResponse,
  Error,
  { currentPassword: string; newPassword: string }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { currentPassword: string; newPassword: string }) =>
      authApi.changePassword(body),
    onSuccess: (session) => {
      queryClient.setQueryData(queryKeys.session, session);
      void queryClient.invalidateQueries({ queryKey: queryKeys.account });
    },
  });
}

export function useForgotPassword(): UseMutationResult<
  { accepted: true; message: string },
  Error,
  { email: string }
> {
  return useMutation({
    mutationFn: (body: { email: string }) => authApi.forgotPassword(body),
  });
}

export function useResetPassword(): UseMutationResult<
  { success: true },
  Error,
  ResetPasswordBody
> {
  return useMutation({
    mutationFn: (body: ResetPasswordBody) => authApi.resetPassword(body),
  });
}

// ————————————————————————————— Own account —————————————————————————————

export function useAccount(): UseQueryResult<AccountDto, Error> {
  return useQuery({ queryKey: queryKeys.account, queryFn: ({ signal }) => meApi.account({ signal }) });
}

export function useAccountSessions(): UseQueryResult<AuthSessionDto[], Error> {
  return useQuery({
    queryKey: queryKeys.accountSessions,
    queryFn: ({ signal }) => meApi.sessions({ signal }),
  });
}

export function useUpdateProfile(): UseMutationResult<AccountDto, Error, UpdateOwnProfileBody> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateOwnProfileBody) => meApi.updateProfile(body),
    onSuccess: (account) => {
      queryClient.setQueryData(queryKeys.account, account);
      void queryClient.invalidateQueries({ queryKey: queryKeys.session });
    },
  });
}

export function useChangeEmail(): UseMutationResult<{ email: string }, Error, ChangeEmailBody> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ChangeEmailBody) => meApi.changeEmail(body),
    onSuccess: () => {
      // The session payload embeds the email, so both caches are stale.
      void queryClient.invalidateQueries({ queryKey: queryKeys.account });
      void queryClient.invalidateQueries({ queryKey: queryKeys.session });
    },
  });
}

export function useRevokeSession(): UseMutationResult<{ revoked: number }, Error, string> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) => meApi.revokeSession(sessionId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.accountSessions });
    },
  });
}

export function useRevokeAllSessions(): UseMutationResult<{ revoked: number }, Error, void> {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: () => authApi.revokeAllSessions(),
    onSuccess: () => {
      // Every session is gone, including this one: the API cleared the cookies.
      queryClient.clear();
      router.replace("/sign-in");
    },
  });
}

// ————————————————————————————— Student data —————————————————————————————

export function useStudentDashboard(termId?: string): UseQueryResult<StudentDashboard, Error> {
  return useQuery({
    queryKey: queryKeys.dashboard.student(termId),
    queryFn: ({ signal }) => dashboardApi.student({ termId }, { signal }),
  });
}

export function useAttendanceSummary(termId?: string): UseQueryResult<AttendanceSummary, Error> {
  return useQuery({
    queryKey: queryKeys.attendance.summary(termId),
    queryFn: ({ signal }) => attendanceApi.summary({ termId }, { signal }),
  });
}

export function useAttendanceHistory(
  filters: AttendanceHistoryFilters,
): UseQueryResult<Paginated<AttendanceHistoryEntry>, Error> {
  return useQuery({
    queryKey: queryKeys.attendance.history(filters),
    queryFn: () => attendanceApi.history(filters),
    // Paging and filtering must not blank the table: the previous page stays
    // visible, dimmed by the `isFetching` indication, until the next one arrives.
    placeholderData: keepPreviousData,
  });
}

export function useSubjectAttendance(
  offeringId: string | null,
): UseQueryResult<SubjectAttendanceDetail, Error> {
  return useQuery({
    queryKey: queryKeys.attendance.subject(offeringId ?? "none"),
    queryFn: ({ signal }) => attendanceApi.subject(offeringId ?? "", { signal }),
    enabled: offeringId !== null,
  });
}

export function useStudentAssessments(
  params: { termId?: string | undefined; courseOfferingId?: string | undefined } = {},
): UseQueryResult<StudentAssessmentsResponse, Error> {
  return useQuery({
    queryKey: queryKeys.assessments.student(params),
    queryFn: ({ signal }) => assessmentsApi.student(params, { signal }),
  });
}

export function useEnrolledOfferings(termId?: string): UseQueryResult<CourseOfferingDto[], Error> {
  return useQuery({
    queryKey: queryKeys.courses.enrolled(termId),
    queryFn: ({ signal }) => coursesApi.enrolledOfferings({ termId }, { signal }),
  });
}

export function useAnnouncements(
  filters: AnnouncementFilters = {},
): UseQueryResult<Paginated<AnnouncementDto>, Error> {
  return useQuery({
    queryKey: queryKeys.announcements.list(filters),
    queryFn: () => announcementsApi.list(filters),
    placeholderData: keepPreviousData,
  });
}

export function useMarkAnnouncementRead(): UseMutationResult<
  { updated: number },
  Error,
  readonly string[]
> {
  const queryClient = useQueryClient();
  return useMutation({
    // A repeat is a no-op server-side, so a retry after a dropped response is safe.
    mutationFn: (announcementIds: readonly string[]) => announcementsApi.markRead(announcementIds),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.announcements.root });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.root });
    },
  });
}

// ————————————————————————————— Notifications —————————————————————————————

export function useNotifications(
  filters: NotificationFilters = {},
): UseQueryResult<Paginated<NotificationDto>, Error> {
  return useQuery({
    queryKey: queryKeys.notifications.list(filters),
    queryFn: () => notificationsApi.list(filters),
    placeholderData: keepPreviousData,
  });
}

/**
 * The unread badge.
 *
 * Polled every 60 seconds — the brief forbids a persistent connection, and an
 * academic portal does not need sub-minute delivery. `meta.silent` keeps the
 * global error handler from raising a toast on every poll while the endpoint is
 * unavailable: the bell simply shows no count.
 */
export function useUnreadCount(): UseQueryResult<NotificationUnreadCount, Error> {
  return useQuery({
    queryKey: queryKeys.notifications.unread,
    queryFn: ({ signal }) => notificationsApi.unreadCount({ signal }),
    refetchInterval: UNREAD_POLL_INTERVAL_MS,
    refetchIntervalInBackground: false,
    staleTime: UNREAD_POLL_INTERVAL_MS,
    retry: false,
    meta: { silent: true },
  });
}

export function useMarkNotificationsRead(): UseMutationResult<
  { updated: number; unread: number },
  Error,
  readonly string[] | undefined
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (notificationIds: readonly string[] | undefined) =>
      notificationsApi.markRead(notificationIds),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.root });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.root });
    },
  });
}

// ————————————————————————————— Shared error helpers —————————————————————————————

/**
 * The message a form should show for a failed mutation.
 *
 * A 422 carries per-field issues, which belong under the field rather than in a
 * toast; this returns the contract's own sentence for the cases where there is no
 * field to attach it to.
 */
export function mutationErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "The request could not be completed.";
}

export function isSilentQueryError(meta: unknown): boolean {
  return typeof meta === "object" && meta !== null && (meta as { silent?: boolean }).silent === true;
}

export { toast };
export type { AnnouncementFilterInput };

// ————————————————————————————— Faculty —————————————————————————————

/** The faculty dashboard summary. */
export function useFacultyDashboard(): UseQueryResult<FacultyDashboard, Error> {
  return useQuery({
    queryKey: facultyKeys.dashboard(),
    queryFn: ({ signal }) => facultyApi.dashboard({ signal }),
  });
}

/** The enrolled roster of one offering, for attendance marking. */
export function useOfferingRoster(offeringId: string | null): UseQueryResult<OfferingRoster, Error> {
  return useQuery({
    queryKey: facultyKeys.roster(offeringId ?? ""),
    queryFn: ({ signal }) => facultyApi.roster(offeringId as string, { signal }),
    enabled: Boolean(offeringId),
  });
}

/** An existing session with its current marks. */
export function useAttendanceSession(sessionId: string | null): UseQueryResult<AttendanceSessionDetail, Error> {
  return useQuery({
    queryKey: facultyKeys.session(sessionId ?? ""),
    queryFn: ({ signal }) => facultyApi.session(sessionId as string, { signal }),
    enabled: Boolean(sessionId),
  });
}

/**
 * Saves a roster.
 *
 * `mode` is the API's draft/submit distinction. A draft is invisible to students, which
 * is what lets a faculty member save a half-checked roster without publishing an error.
 * The idempotency key is generated per submission so a retry after a dropped response
 * replays rather than duplicating.
 */
export function useSaveRoster(): UseMutationResult<
  AttendanceSessionDetail,
  Error,
  { sessionId: string | null; body: SaveAttendanceRequest }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ sessionId, body }: { sessionId: string | null; body: SaveAttendanceRequest }) => {
      const key = createIdempotencyKey();
      return sessionId ? facultyApi.updateRoster(sessionId, body, key) : facultyApi.saveRoster(body, key);
    },
    onSuccess: (detail) => {
      // The roster changed, so every derived figure is stale: the session, the offering's
      // report, the faculty dashboard and the affected students' attendance.
      void queryClient.invalidateQueries({ queryKey: facultyKeys.session(detail.session.id) });
      void queryClient.invalidateQueries({ queryKey: ["attendance"] });
      void queryClient.invalidateQueries({ queryKey: facultyKeys.dashboard() });
      void queryClient.invalidateQueries({ queryKey: ["faculty", "report"] });
    },
  });
}

/** Assessments on the caller's offerings. */
export function useFacultyAssessments(
  filters: { courseOfferingId?: string; state?: string; incompleteOnly?: boolean; page?: number; pageSize?: number } = {},
): UseQueryResult<Paginated<AssessmentDefinitionDto>, Error> {
  return useQuery({
    queryKey: facultyKeys.assessments(filters as Record<string, unknown>),
    queryFn: () => facultyApi.assessments(filters),
    placeholderData: keepPreviousData,
  });
}

/** The marks grid for one assessment. */
export function useMarksGrid(assessmentId: string | null): UseQueryResult<MarksGrid, Error> {
  return useQuery({
    queryKey: facultyKeys.marksGrid(assessmentId ?? ""),
    queryFn: ({ signal }) => facultyApi.marksGrid(assessmentId as string, { signal }),
    enabled: Boolean(assessmentId),
  });
}

/** Saves marks (draft or submit). */
export function useSaveMarks(): UseMutationResult<
  SaveAssessmentResultsResponse,
  Error,
  { assessmentId: string; body: SaveAssessmentResultsRequest }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ assessmentId, body }) =>
      facultyApi.saveMarks(assessmentId, body, createIdempotencyKey()),
    onSuccess: (_result, variables) => {
      void queryClient.invalidateQueries({ queryKey: facultyKeys.marksGrid(variables.assessmentId) });
      void queryClient.invalidateQueries({ queryKey: ["faculty", "assessments"] });
      void queryClient.invalidateQueries({ queryKey: facultyKeys.dashboard() });
      void queryClient.invalidateQueries({ queryKey: ["faculty", "report"] });
    },
  });
}

/** Publishes an assessment's results so students can see them. */
export function usePublishAssessment(): UseMutationResult<
  PublishAssessmentResponse,
  Error,
  { assessmentId: string; body: PublishAssessmentRequest }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ assessmentId, body }) =>
      facultyApi.publish(assessmentId, body, createIdempotencyKey()),
    onSuccess: (_result, variables) => {
      // Publishing changes what a student can see, so every assessment-derived cache for
      // those students is now stale.
      void queryClient.invalidateQueries({ queryKey: ["assessments"] });
      void queryClient.invalidateQueries({ queryKey: facultyKeys.marksGrid(variables.assessmentId) });
      void queryClient.invalidateQueries({ queryKey: ["faculty"] });
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
  });
}

/** Creates a CT-1, CT-2 or assignment definition. */
export function useCreateAssessment(): UseMutationResult<
  AssessmentDefinitionDto,
  Error,
  CreateAssessmentRequest
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateAssessmentRequest) => facultyApi.createAssessment(body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["faculty", "assessments"] });
      void queryClient.invalidateQueries({ queryKey: facultyKeys.dashboard() });
    },
  });
}

/** The course attendance report for one offering. */
export function useAttendanceReport(offeringId: string | null): UseQueryResult<CourseAttendanceReport, Error> {
  return useQuery({
    queryKey: facultyKeys.attendanceReport(offeringId ?? ""),
    queryFn: ({ signal }) => facultyApi.attendanceReport(offeringId as string, { signal }),
    enabled: Boolean(offeringId),
  });
}

/** The course assessment report for one offering. */
export function useAssessmentReport(offeringId: string | null): UseQueryResult<CourseAssessmentReport, Error> {
  return useQuery({
    queryKey: facultyKeys.assessmentReport(offeringId ?? ""),
    queryFn: ({ signal }) => facultyApi.assessmentReport(offeringId as string, { signal }),
    enabled: Boolean(offeringId),
  });
}

/**
 * A fresh idempotency key per logical submission.
 *
 * `crypto.randomUUID` is available in every browser that can run this app; the fallback
 * exists only so a test environment without it does not fail on a missing global.
 */
function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// ————————————————————————————— Administrator —————————————————————————————

export function useAdminDashboard(): UseQueryResult<AdminDashboard, Error> {
  return useQuery({
    queryKey: ["admin", "dashboard"],
    queryFn: ({ signal }) => adminApi.dashboard({ signal }),
  });
}

export function useAdminStudents(
  query: { page?: number; pageSize?: number; search?: string; programmeId?: string; sectionId?: string; status?: string } = {},
): UseQueryResult<Paginated<StudentProfileDto>, Error> {
  return useQuery({
    queryKey: ["admin", "students", query],
    queryFn: () => adminApi.students(query),
    placeholderData: keepPreviousData,
  });
}

export function useAdminFaculty(
  query: { page?: number; pageSize?: number; search?: string; departmentId?: string } = {},
): UseQueryResult<Paginated<FacultyProfileDto>, Error> {
  return useQuery({
    queryKey: ["admin", "faculty", query],
    queryFn: () => adminApi.faculty(query),
    placeholderData: keepPreviousData,
  });
}

/** The academic hierarchy. Structural data changes rarely, so it is cached for longer. */
export function useAcademicStructure(): UseQueryResult<AcademicStructureTree, Error> {
  return useQuery({
    queryKey: ["admin", "structure"],
    queryFn: ({ signal }) => adminApi.structure({ signal }),
    staleTime: 5 * 60_000,
  });
}

export function useAuditLogs(
  query: { page?: number; pageSize?: number; action?: string; resourceType?: string; search?: string } = {},
): UseQueryResult<Paginated<AuditLogDto>, Error> {
  return useQuery({
    queryKey: ["admin", "audit", query],
    queryFn: () => adminApi.auditLogs(query),
    placeholderData: keepPreviousData,
  });
}

export function useInstitutionalSettings(): UseQueryResult<InstitutionalSettingsDto, Error> {
  return useQuery({
    queryKey: ["admin", "settings"],
    queryFn: ({ signal }) => adminApi.settings({ signal }),
    staleTime: 5 * 60_000,
  });
}

// ————————————————————————————— Administrator mutations —————————————————————————————

/**
 * One hook factory for every administrator create operation.
 *
 * Each entity invalidates the structure cache — they all live in the same hierarchy, so a
 * new section genuinely changes what the structure page and every cascading select should
 * show. A single factory keeps that policy in one place instead of repeating it ten times
 * and getting it subtly wrong in three.
 */
function useCreateEntity<TInput, TResult>(
  mutationFn: (input: TInput) => Promise<TResult>,
): UseMutationResult<TResult, Error, TInput> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "structure"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "courses"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "offerings"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "students"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "faculty"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "dashboard"] });
    },
  });
}

export const useCreateDepartment = () => useCreateEntity(adminWriteApi.createDepartment);
export const useCreateProgramme = () => useCreateEntity(adminWriteApi.createProgramme);
export const useCreateAcademicYear = () => useCreateEntity(adminWriteApi.createAcademicYear);
export const useCreateAcademicTerm = () => useCreateEntity(adminWriteApi.createAcademicTerm);
export const useCreateBatch = () => useCreateEntity(adminWriteApi.createBatch);
export const useCreateSection = () => useCreateEntity(adminWriteApi.createSection);
export const useCreateCourse = () => useCreateEntity(adminWriteApi.createCourse);
export const useCreateOffering = () => useCreateEntity(adminWriteApi.createOffering);
export const useCreateStudent = () => useCreateEntity(adminWriteApi.createStudent);
export const useCreateFaculty = () => useCreateEntity(adminWriteApi.createFaculty);

// ————————————————————————————— Institutional communication —————————————————————————————

/** Announcements, including drafts when the caller can manage them. */
export function useManageAnnouncements(
  query: { page?: number; pageSize?: number; includeDrafts?: boolean; search?: string } = {},
): UseQueryResult<Paginated<AnnouncementDto>, Error> {
  return useQuery({
    queryKey: ["admin", "announcements", query],
    queryFn: () => communicationApi.list(query),
    placeholderData: keepPreviousData,
  });
}

/** Creates an announcement, as a draft or published. */
export function useCreateAnnouncement(): UseMutationResult<
  AnnouncementDto,
  Error,
  CreateAnnouncementRequest
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateAnnouncementRequest) => communicationApi.create(body),
    onSuccess: () => {
      // A new announcement changes every audience feed, so the student-side cache for
      // announcements is discarded rather than patched.
      void queryClient.invalidateQueries({ queryKey: ["admin", "announcements"] });
      void queryClient.invalidateQueries({ queryKey: ["announcements"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

/**
 * Resolves a broadcast target to a recipient count.
 *
 * Kept as a query (not a mutation) so it re-runs as the registrar changes the selection and
 * so an identical target is not re-counted on every keystroke of the message body — the key
 * is the target only, not the content.
 */
export function useBroadcastPreview(target: BroadcastTarget | null): UseQueryResult<BroadcastPreview, Error> {
  return useQuery({
    queryKey: ["admin", "broadcast-preview", target],
    queryFn: () => communicationApi.previewBroadcast(target as BroadcastTarget),
    enabled: Boolean(target),
    // The count changes whenever somebody is enrolled or archived.
    staleTime: 30_000,
  });
}

/** Sends the broadcast. */
export function useSendBroadcast(): UseMutationResult<
  BroadcastNotificationResponse,
  Error,
  BroadcastNotificationRequest
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: BroadcastNotificationRequest) => communicationApi.broadcast(body),
    onSuccess: () => {
      // The recipients are not known to the client, so the whole notification group is
      // invalidated rather than individual feeds being patched.
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

/**
 * The faculty attendance monitoring list.
 *
 * A short stale time because the statuses are clock-dependent: a class that was "in
 * progress" two minutes ago may now be "awaiting submission", and the dashboard must not
 * show a stale label next to a live reminder.
 */
export function useFacultyMonitoring(
  range: { from?: string; to?: string; status?: string } = {},
): UseQueryResult<FacultyMonitoring, Error> {
  return useQuery({
    queryKey: ["faculty", "monitoring", range],
    queryFn: ({ signal }) => facultyApi.monitoring({ ...range }).catch((error: unknown) => {
      throw error;
    }),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}
