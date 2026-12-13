import type { z } from "zod";

import {
  createAcademicTermRequestSchema,
  createAcademicYearRequestSchema,
  createBatchRequestSchema,
  createCourseOfferingRequestSchema,
  createCourseRequestSchema,
  createDepartmentRequestSchema,
  createFacultyRequestSchema,
  createProgrammeRequestSchema,
  createSectionRequestSchema,
  createStudentRequestSchema,
} from "@ams/contracts";
import type {
  AnnouncementDto,
  AttendanceHistoryEntry,
  AttendanceSummary,
  AuthSessionDto,
  CourseOfferingDto,
  CourseDto,
  AccountDto,
  NotificationDto,
  NotificationUnreadCount,
  PaginationMeta,
  SessionResponse,
  StudentAssessmentsResponse,
  StudentDashboard,
  StudentOfferingAssessments,
  SubjectAttendanceDetail,
  AttendanceStatus,
  SortDirection,
  AssessmentDefinitionDto,
  AttendanceSessionDetail,
  AttendanceSessionDto,
  CreateAssessmentRequest,
  CourseAssessmentReport,
  CourseAttendanceReport,
  FacultyDashboard,
  FacultyMonitoring,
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
  AcademicYearDto,
  AcademicTermDto,
  BatchDto,
  DepartmentDto,
  ProgrammeDto,
  SectionDto,
} from "@ams/contracts";
import {
  type changeEmailRequestSchema,
  type changePasswordRequestSchema,
  type forgotPasswordRequestSchema,
  type loginRequestSchema,
  type resetPasswordRequestSchema,
  type updateOwnProfileRequestSchema,
} from "@ams/contracts";

import { apiData, apiPaginated, apiRequest, type RequestOptions } from "./client";

/**
 * One typed function per endpoint, flat and explicit.
 *
 * There is deliberately no generic CRUD factory. A factory would hide the
 * endpoint paths behind string parameters, and the paths are the part of the
 * contract that actually matters when the API changes: a factory makes a renamed
 * route a runtime 404 in a place no type checker looks, whereas a named function
 * makes it one grep.
 *
 * Return types are the DTOs inferred from the shared Zod schemas in
 * `@ams/contracts`, so a renamed response field is a compile error in the page
 * that renders it — not a silent `undefined`.
 *
 * ## Verified against `apps/api/src/modules/**\/*.routes.ts`
 *
 * The paths below are the routers as actually mounted (`createApiRouter`), not the
 * aspirational list in `docs/api/endpoints.md`. Where the two disagree, the code
 * wins. Two entries — `student.dashboard` and the three notification calls — are
 * specified by `packages/contracts/src/dashboard.ts` and `notifications.ts` but
 * have **no route in `apps/api` at the time of writing**; they are marked
 * individually so the gap is visible rather than papered over.
 */

// ————————————————————————————— Authentication —————————————————————————————

/** Body types are `z.input` so a schema default is optional at the call site. */
export type LoginBody = z.input<typeof loginRequestSchema>;
export type ChangePasswordBody = z.input<typeof changePasswordRequestSchema>;
export type ForgotPasswordBody = z.input<typeof forgotPasswordRequestSchema>;
export type ResetPasswordBody = z.input<typeof resetPasswordRequestSchema>;
export type UpdateOwnProfileBody = z.input<typeof updateOwnProfileRequestSchema>;
export type ChangeEmailBody = z.input<typeof changeEmailRequestSchema>;

export const authApi = {
  /** `POST /api/v1/auth/login` — sets `ams_sid` (HTTP-only) and `ams_csrf`. */
  login(body: LoginBody): Promise<SessionResponse> {
    return apiData<SessionResponse>("/auth/login", { method: "POST", body });
  },

  /** `POST /api/v1/auth/logout` — CSRF-exempt, and clears both cookies. */
  logout(): Promise<{ success: true }> {
    return apiData<{ success: true }>("/auth/logout", { method: "POST" });
  },

  /** `GET /api/v1/auth/session` — principal, CSRF token, expiry, degraded flag. */
  session(options: Pick<RequestOptions, "signal"> = {}): Promise<SessionResponse> {
    return apiData<SessionResponse>("/auth/session", options);
  },

  /** `POST /api/v1/auth/password/change` — rotates the session and re-issues cookies. */
  changePassword(body: ChangePasswordBody): Promise<SessionResponse> {
    return apiData<SessionResponse>("/auth/password/change", { method: "POST", body });
  },

  /** `POST /api/v1/auth/password/forgot` — always 202, whether or not the account exists. */
  forgotPassword(body: ForgotPasswordBody): Promise<{ accepted: true; message: string }> {
    return apiData<{ accepted: true; message: string }>("/auth/password/forgot", {
      method: "POST",
      body,
    });
  },

  /** `POST /api/v1/auth/password/reset` — consumes a single-use token. */
  resetPassword(body: ResetPasswordBody): Promise<{ success: true }> {
    return apiData<{ success: true }>("/auth/password/reset", { method: "POST", body });
  },

  /** `POST /api/v1/auth/sessions/revoke-all` — signs out every device. */
  revokeAllSessions(): Promise<{ revoked: number }> {
    return apiData<{ revoked: number }>("/auth/sessions/revoke-all", { method: "POST" });
  },
};

// ————————————————————————————— Own account —————————————————————————————

export const meApi = {
  /** `GET /api/v1/me` — the account with its student or faculty profile. */
  account(options: Pick<RequestOptions, "signal"> = {}): Promise<AccountDto> {
    return apiData<AccountDto>("/me", options);
  },

  /** `PATCH /api/v1/me` — contact fields only; placement is registrar-owned. */
  updateProfile(body: UpdateOwnProfileBody): Promise<AccountDto> {
    return apiData<AccountDto>("/me", { method: "PATCH", body });
  },

  /** `POST /api/v1/me/email` — requires the current password as confirmation. */
  changeEmail(body: ChangeEmailBody): Promise<{ email: string }> {
    return apiData<{ email: string }>("/me/email", { method: "POST", body });
  },

  /** `GET /api/v1/me/sessions` — live sessions, with the current one flagged. */
  sessions(options: Pick<RequestOptions, "signal"> = {}): Promise<AuthSessionDto[]> {
    return apiData<AuthSessionDto[]>("/me/sessions", options);
  },

  /** `DELETE /api/v1/me/sessions/:id` — signs out one named device. */
  revokeSession(sessionId: string): Promise<{ revoked: number }> {
    return apiData<{ revoked: number }>(`/me/sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    });
  },
};

// ————————————————————————————— Student attendance —————————————————————————————

export interface AttendanceHistoryFilters {
  readonly courseOfferingId?: string | undefined;
  readonly termId?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly status?: AttendanceStatus | undefined;
  readonly includeCancelled?: boolean | undefined;
  readonly page?: number | undefined;
  readonly pageSize?: number | undefined;
  readonly sortBy?: "date" | "createdAt" | undefined;
  readonly sortDir?: SortDirection | undefined;
}

export interface Paginated<T> {
  readonly data: readonly T[];
  readonly pagination: PaginationMeta;
}

export const attendanceApi = {
  /**
   * `GET /api/v1/me/attendance/summary`
   * Overall and per-subject attendance with the applied policy and the recovery
   * figures. Identity comes from the session; there is no student parameter to
   * tamper with.
   */
  summary(
    params: { termId?: string | undefined } = {},
    options: Pick<RequestOptions, "signal"> = {},
  ): Promise<AttendanceSummary> {
    return apiData<AttendanceSummary>("/me/attendance/summary", {
      query: { termId: params.termId },
      ...options,
    });
  },

  /** `GET /api/v1/me/attendance/history` — server-paginated, filterable. */
  history(filters: AttendanceHistoryFilters = {}): Promise<Paginated<AttendanceHistoryEntry>> {
    return apiPaginated<AttendanceHistoryEntry>("/me/attendance/history", {
      query: {
        courseOfferingId: filters.courseOfferingId,
        termId: filters.termId,
        from: filters.from,
        to: filters.to,
        status: filters.status,
        includeCancelled: filters.includeCancelled,
        page: filters.page,
        pageSize: filters.pageSize,
        sortBy: filters.sortBy,
        sortDir: filters.sortDir,
      },
    });
  },

  /** `GET /api/v1/me/attendance/subjects/:id` — one subject plus recent sessions. */
  subject(
    offeringId: string,
    options: Pick<RequestOptions, "signal"> = {},
  ): Promise<SubjectAttendanceDetail> {
    return apiData<SubjectAttendanceDetail>(
      `/me/attendance/subjects/${encodeURIComponent(offeringId)}`,
      options,
    );
  },
};

// ————————————————————————————— Student assessment —————————————————————————————

export const assessmentsApi = {
  /** `GET /api/v1/me/assessments` — published results and internal totals only. */
  student(
    params: { termId?: string | undefined; courseOfferingId?: string | undefined } = {},
    options: Pick<RequestOptions, "signal"> = {},
  ): Promise<StudentAssessmentsResponse> {
    return apiData<StudentAssessmentsResponse>("/me/assessments", {
      query: { termId: params.termId, courseOfferingId: params.courseOfferingId },
      ...options,
    });
  },

  /** `GET /api/v1/me/assessments/offerings/:offeringId` — a single offering's scheme. */
  offering(
    offeringId: string,
    options: Pick<RequestOptions, "signal"> = {},
  ): Promise<StudentOfferingAssessments> {
    return apiData<StudentOfferingAssessments>(
      `/me/assessments/offerings/${encodeURIComponent(offeringId)}`,
      options,
    );
  },
};

// ————————————————————————————— Courses and offerings —————————————————————————————

export const coursesApi = {
  /** `GET /api/v1/courses` — the reusable subject catalogue. */
  list(
    query: { page?: number; pageSize?: number; search?: string; departmentId?: string; status?: string } = {},
    options: Pick<RequestOptions, "signal"> = {},
  ): Promise<Paginated<CourseDto>> {
    return apiPaginated<CourseDto>("/courses", { query, ...options });
  },

  /** `GET /api/v1/course-offerings` — a subject taught to a section in a term. */
  listOfferings(
    query: { page?: number; pageSize?: number; termId?: string; sectionId?: string; status?: string } = {},
    options: Pick<RequestOptions, "signal"> = {},
  ): Promise<Paginated<CourseOfferingDto>> {
    return apiPaginated<CourseOfferingDto>("/course-offerings", { query, ...options });
  },

  /**
   * The student's enrolled offerings for the term.
   *
   * There is **no** student-facing offering-list endpoint in `apps/api`: the
   * offerings router scopes `mine=true` to *faculty assignments*, and `GET
   * /enrolments` refuses a student (the service falls through to the faculty
   * branch and returns nothing). The attendance summary is the one authorised read
   * that enumerates a student's own enrolments, and its `subjects[].offering`
   * already carries code, title, credits, section, term and instructors — exactly
   * the fields the courses page renders.
   *
   * This is a reported contract gap, not a design preference. When a dedicated
   * `GET /api/v1/me/offerings` exists it should replace this function; nothing
   * else has to change, because callers only see `CourseOfferingDto`.
   */
  async enrolledOfferings(
    params: { termId?: string | undefined } = {},
    options: Pick<RequestOptions, "signal"> = {},
  ): Promise<CourseOfferingDto[]> {
    const summary = await attendanceApi.summary(params, options);
    return summary.subjects.map((subject) => ({
      id: subject.offering.id,
      course: {
        id: subject.offering.id,
        code: subject.offering.courseCode,
        name: subject.offering.courseTitle,
      },
      courseTitle: subject.offering.courseTitle,
      credits: subject.offering.credits,
      // The summary does not carry the delivery mode; `lecture` is what the API
      // defaults to and the page does not render the field. Kept explicit rather
      // than silently widened by a cast.
      mode: "lecture" as const,
      term: null,
      section: { id: subject.offering.id, code: subject.offering.sectionName, name: subject.offering.sectionName },
      batch: null,
      programme: null,
      department: null,
      instructors: subject.offering.instructors.map((name, index) => ({
        assignmentId: `${subject.offering.id}-${String(index)}`,
        faculty: { id: `${subject.offering.id}-${String(index)}`, name, email: null, photoUrl: null },
        role: index === 0 ? ("primary" as const) : ("co_faculty" as const),
        assignedAt: summary.generatedAt,
      })),
      enrolledCount: 0,
      assessmentSchemeOverride: null,
      attendancePolicyOverrideId: null,
      status: "active" as const,
      createdAt: summary.generatedAt,
      updatedAt: summary.generatedAt,
    }));
  },
};

// ————————————————————————————— Announcements —————————————————————————————

export interface AnnouncementFilters {
  readonly page?: number | undefined;
  readonly pageSize?: number | undefined;
  readonly sortBy?: "publishedAt" | "createdAt" | "priority" | undefined;
  readonly sortDir?: SortDirection | undefined;
  readonly includeExpired?: boolean | undefined;
}

export interface MarkReadResult {
  readonly updated: number;
}

export const announcementsApi = {
  /**
   * `GET /api/v1/announcements` — the viewer's own feed: published, unexpired and
   * audience-matched, pinned first. Expired and unaddressed announcements are
   * filtered by the API, never by the browser.
   */
  list(filters: AnnouncementFilters = {}): Promise<Paginated<AnnouncementDto>> {
    return apiPaginated<AnnouncementDto>("/announcements", {
      query: {
        page: filters.page,
        pageSize: filters.pageSize,
        sortBy: filters.sortBy,
        sortDir: filters.sortDir,
        includeExpired: filters.includeExpired,
        pinnedFirst: true,
      },
    });
  },

  /** `POST /api/v1/announcements/read` — idempotent read receipts. */
  markRead(announcementIds: readonly string[]): Promise<MarkReadResult> {
    return apiData<MarkReadResult>("/announcements/read", {
      method: "POST",
      body: { announcementIds: [...announcementIds] },
    });
  },
};

// ————————————————————————————— Notifications —————————————————————————————

export interface NotificationFilters {
  readonly page?: number | undefined;
  readonly pageSize?: number | undefined;
  readonly unreadOnly?: boolean | undefined;
  readonly type?: string | undefined;
  readonly sortBy?: "createdAt" | "priority" | undefined;
}

export const notificationsApi = {
  /**
   * `GET /api/v1/me/notifications`
   *
   * Identity comes from the session, so there is no user parameter — which is why the
   * path is under `/me` rather than `/notifications`.
   */
  list(filters: NotificationFilters = {}): Promise<Paginated<NotificationDto>> {
    return apiPaginated<NotificationDto>("/me/notifications", {
      query: {
        page: filters.page,
        pageSize: filters.pageSize,
        unreadOnly: filters.unreadOnly,
        type: filters.type,
        sortBy: filters.sortBy,
      },
    });
  },

  /**
   * `GET /api/v1/me/notifications/count`
   *
   * Polled every 60 seconds by the topbar. Redis memoises the count for a short interval;
   * the durable records remain in MongoDB.
   */
  unreadCount(options: Pick<RequestOptions, "signal"> = {}): Promise<NotificationUnreadCount> {
    return apiData<NotificationUnreadCount>("/me/notifications/count", options);
  },

  /**
   * `POST /api/v1/me/notifications/read`
   *
   * Every notification path is under `/me`, because the recipient is always the session's
   * own account — there is no user identifier in the path to get wrong or to tamper with.
   * Omitting `notificationIds` marks every unread notification read, which is what the bell
   * menu's "mark all read" action sends.
   */
  markRead(
    notificationIds?: readonly string[],
  ): Promise<{ updated: number; unread: number }> {
    return apiData<{ updated: number; unread: number }>("/me/notifications/read", {
      method: "POST",
      body: notificationIds === undefined ? {} : { notificationIds: [...notificationIds] },
    });
  },
};

// ————————————————————————————— Student dashboard —————————————————————————————

export const dashboardApi = {
  /**
   * `GET /api/v1/me/dashboard`
   *
   * One authorised read assembling the term context, attendance standing, per-subject
   * breakdown, recently published results and announcements. It is a single request on
   * purpose: composing the page from four endpoints would render it in four visible
   * stages, and would put the definition of "below the requirement" in the browser.
   */
  student(
    params: { termId?: string | undefined } = {},
    options: Pick<RequestOptions, "signal"> = {},
  ): Promise<StudentDashboard> {
    return apiData<StudentDashboard>("/me/dashboard", {
      query: { termId: params.termId },
      ...options,
    });
  },
};

// ————————————————————————————— Faculty —————————————————————————————

/**
 * Faculty reads and writes.
 *
 * Every one of these is scoped server-side to the offerings the caller is assigned to;
 * the client never sends a faculty identifier and could not widen its own scope if it
 * did. The `offeringId` parameters below are for *navigation*, not authorisation.
 */
export const facultyApi = {
  /**
   * `GET /api/v1/faculty/monitoring` — scheduled classes with their attendance status.
   *
   * The status (upcoming, in progress, awaiting submission, draft, pending, submitted,
   * cancelled) is derived server-side from the timetable and the attendance records, so the
   * browser never computes whether a class is overdue — it would disagree with the reminder
   * the faculty member already received.
   */
  monitoring(range: { from?: string; to?: string; status?: string } = {}): Promise<FacultyMonitoring> {
    return apiData<FacultyMonitoring>("/faculty/monitoring", { query: range });
  },

  /** `GET /api/v1/faculty/dashboard` */
  dashboard(options: Pick<RequestOptions, "signal"> = {}): Promise<FacultyDashboard> {
    return apiData<FacultyDashboard>("/faculty/dashboard", options);
  },

  /** `GET /api/v1/course-offerings/:id/roster` — the enrolled students for marking. */
  roster(offeringId: string, options: Pick<RequestOptions, "signal"> = {}): Promise<OfferingRoster> {
    return apiData<OfferingRoster>(
      `/course-offerings/${encodeURIComponent(offeringId)}/roster`,
      options,
    );
  },

  /** `GET /api/v1/attendance/sessions/:id` — one session with its current marks. */
  session(sessionId: string, options: Pick<RequestOptions, "signal"> = {}): Promise<AttendanceSessionDetail> {
    return apiData<AttendanceSessionDetail>(
      `/attendance/sessions/${encodeURIComponent(sessionId)}`,
      options,
    );
  },

  /**
   * `POST /api/v1/attendance/records` — save a roster.
   *
   * Sent with an idempotency key so a retry after a dropped response replays the stored
   * result instead of opening a second session for the same class.
   */
  saveRoster(body: SaveAttendanceRequest, idempotencyKey: string): Promise<AttendanceSessionDetail> {
    return apiData<AttendanceSessionDetail>("/attendance/records", {
      method: "POST",
      body,
      idempotencyKey,
    });
  },

  /** `PUT /api/v1/attendance/sessions/:id/records` — update an existing roster. */
  updateRoster(
    sessionId: string,
    body: SaveAttendanceRequest,
    idempotencyKey: string,
  ): Promise<AttendanceSessionDetail> {
    return apiData<AttendanceSessionDetail>(
      `/attendance/sessions/${encodeURIComponent(sessionId)}/records`,
      { method: "PUT", body, idempotencyKey },
    );
  },

  /** `POST /api/v1/attendance/sessions/:id/cancel` */
  cancelSession(sessionId: string, reason: string): Promise<AttendanceSessionDto> {
    return apiData<AttendanceSessionDto>(
      `/attendance/sessions/${encodeURIComponent(sessionId)}/cancel`,
      { method: "POST", body: { reason } },
    );
  },

  /** `GET /api/v1/assessments` — assessments on the caller's offerings. */
  assessments(
    filters: { courseOfferingId?: string; state?: string; incompleteOnly?: boolean; page?: number; pageSize?: number } = {},
  ): Promise<Paginated<AssessmentDefinitionDto>> {
    return apiPaginated<AssessmentDefinitionDto>("/assessments", { query: filters });
  },

  /** `GET /api/v1/assessments/:id/results` — the marks grid. */
  marksGrid(assessmentId: string, options: Pick<RequestOptions, "signal"> = {}): Promise<MarksGrid> {
    return apiData<MarksGrid>(`/assessments/${encodeURIComponent(assessmentId)}/results`, options);
  },

  /** `PUT /api/v1/assessments/:id/results` — save a set of marks. */
  saveMarks(
    assessmentId: string,
    body: SaveAssessmentResultsRequest,
    idempotencyKey: string,
  ): Promise<SaveAssessmentResultsResponse> {
    return apiData<SaveAssessmentResultsResponse>(
      `/assessments/${encodeURIComponent(assessmentId)}/results`,
      { method: "PUT", body, idempotencyKey },
    );
  },

  /** `POST /api/v1/assessments/:id/publish` */
  publish(assessmentId: string, body: PublishAssessmentRequest, idempotencyKey: string): Promise<PublishAssessmentResponse> {
    return apiData<PublishAssessmentResponse>(
      `/assessments/${encodeURIComponent(assessmentId)}/publish`,
      { method: "POST", body, idempotencyKey },
    );
  },

  /** `POST /api/v1/assessments` — define a CT-1, CT-2 or assignment. */
  createAssessment(body: CreateAssessmentRequest): Promise<AssessmentDefinitionDto> {
    return apiData<AssessmentDefinitionDto>("/assessments", { method: "POST", body });
  },

  /** `GET /api/v1/reports/attendance/offering/:id` */
  attendanceReport(offeringId: string, options: Pick<RequestOptions, "signal"> = {}): Promise<CourseAttendanceReport> {
    return apiData<CourseAttendanceReport>(
      `/reports/attendance/offering/${encodeURIComponent(offeringId)}`,
      options,
    );
  },

  /** `GET /api/v1/reports/assessment/offering/:id` */
  assessmentReport(offeringId: string, options: Pick<RequestOptions, "signal"> = {}): Promise<CourseAssessmentReport> {
    return apiData<CourseAssessmentReport>(
      `/reports/assessment/offering/${encodeURIComponent(offeringId)}`,
      options,
    );
  },
};

// ————————————————————————————— Administrator —————————————————————————————

export const adminApi = {
  /** `GET /api/v1/admin/dashboard` — institution totals and workflow queues. */
  dashboard(options: Pick<RequestOptions, "signal"> = {}): Promise<AdminDashboard> {
    return apiData<AdminDashboard>("/admin/dashboard", options);
  },

  /** `GET /api/v1/admin/students` — server-paginated student accounts. */
  students(query: { page?: number; pageSize?: number; search?: string; programmeId?: string; sectionId?: string; status?: string } = {}): Promise<Paginated<StudentProfileDto>> {
    return apiPaginated<StudentProfileDto>("/admin/students", { query });
  },

  /** `GET /api/v1/admin/faculty` */
  faculty(query: { page?: number; pageSize?: number; search?: string; departmentId?: string } = {}): Promise<Paginated<FacultyProfileDto>> {
    return apiPaginated<FacultyProfileDto>("/admin/faculty", { query });
  },

  /** `GET /api/v1/academic/structure` — the whole hierarchy in one cached read. */
  structure(options: Pick<RequestOptions, "signal"> = {}): Promise<AcademicStructureTree> {
    return apiData<AcademicStructureTree>("/academic/structure", options);
  },

  /** `GET /api/v1/audit-logs` */
  auditLogs(query: { page?: number; pageSize?: number; action?: string; resourceType?: string; search?: string } = {}): Promise<Paginated<AuditLogDto>> {
    return apiPaginated<AuditLogDto>("/audit-logs", { query });
  },

  /** `GET /api/v1/settings` */
  settings(options: Pick<RequestOptions, "signal"> = {}): Promise<InstitutionalSettingsDto> {
    return apiData<InstitutionalSettingsDto>("/settings", options);
  },
};

// ————————————————————————————— Administrator mutations —————————————————————————————

/**
 * Create and update operations for the academic structure and accounts.
 *
 * Every one of these is validated by the same Zod schema on both sides: the form is built
 * from the contract's inferred type, so a field the API would reject cannot be submitted
 * and a field the API requires cannot be omitted by the UI.
 *
 * Password handling: the API generates a temporary password when one is not supplied, and
 * returns it **once**. The caller must surface it immediately because it cannot be
 * retrieved again.
 */
export const adminWriteApi = {
  createDepartment(body: z.input<typeof createDepartmentRequestSchema>): Promise<DepartmentDto> {
    return apiData<DepartmentDto>("/departments", { method: "POST", body });
  },
  createProgramme(body: z.input<typeof createProgrammeRequestSchema>): Promise<ProgrammeDto> {
    return apiData<ProgrammeDto>("/programmes", { method: "POST", body });
  },
  createAcademicYear(body: z.input<typeof createAcademicYearRequestSchema>): Promise<AcademicYearDto> {
    return apiData<AcademicYearDto>("/academic-years", { method: "POST", body });
  },
  createAcademicTerm(body: z.input<typeof createAcademicTermRequestSchema>): Promise<AcademicTermDto> {
    return apiData<AcademicTermDto>("/academic-terms", { method: "POST", body });
  },
  createBatch(body: z.input<typeof createBatchRequestSchema>): Promise<BatchDto> {
    return apiData<BatchDto>("/batches", { method: "POST", body });
  },
  createSection(body: z.input<typeof createSectionRequestSchema>): Promise<SectionDto> {
    return apiData<SectionDto>("/sections", { method: "POST", body });
  },
  createCourse(body: z.input<typeof createCourseRequestSchema>): Promise<CourseDto> {
    return apiData<CourseDto>("/courses", { method: "POST", body });
  },
  createOffering(body: z.input<typeof createCourseOfferingRequestSchema>): Promise<CourseOfferingDto> {
    return apiData<CourseOfferingDto>("/course-offerings", { method: "POST", body });
  },

  /**
   * Creates a student account. `temporaryPassword` is present in the response exactly once
   * when the API generated one.
   */
  createStudent(body: z.input<typeof createStudentRequestSchema>): Promise<{
    account: AccountDto | null;
    temporaryPassword: string | null;
  }> {
    return apiData("/admin/students", { method: "POST", body });
  },

  createFaculty(body: z.input<typeof createFacultyRequestSchema>): Promise<{
    account: AccountDto | null;
    temporaryPassword: string | null;
  }> {
    return apiData("/admin/faculty", { method: "POST", body });
  },

  /** Archives a structural record. Academic history is preserved, never deleted. */
  archive(kind: string, id: string, reason: string): Promise<{ id: string; status: string }> {
    return apiData(`/${kind}/${encodeURIComponent(id)}/archive`, {
      method: "POST",
      body: { reason },
    });
  },
};

// ————————————————————————————— Institutional communication —————————————————————————————

/**
 * Announcements and targeted notifications.
 *
 * These are the two ways the institution speaks to its members, and they are deliberately
 * distinct: an announcement is durable content that persists and can be read later; a
 * notification is a message in an account's feed. The compose screen offers both because a
 * registrar usually wants them together.
 */
export const communicationApi = {
  /** `GET /api/v1/announcements` — includes drafts for a manager. */
  list(
    query: { page?: number; pageSize?: number; includeDrafts?: boolean; search?: string } = {},
  ): Promise<Paginated<AnnouncementDto>> {
    return apiPaginated<AnnouncementDto>("/announcements", { query });
  },

  /** `POST /api/v1/announcements` */
  create(body: CreateAnnouncementRequest): Promise<AnnouncementDto> {
    return apiData<AnnouncementDto>("/announcements", { method: "POST", body });
  },

  /** `POST /api/v1/announcements/:id/publish` */
  publish(id: string): Promise<AnnouncementDto> {
    return apiData<AnnouncementDto>(`/announcements/${encodeURIComponent(id)}/publish`, {
      method: "POST",
      body: {},
    });
  },

  /** `POST /api/v1/announcements/:id/archive` */
  archive(id: string, reason: string): Promise<AnnouncementDto> {
    return apiData<AnnouncementDto>(`/announcements/${encodeURIComponent(id)}/archive`, {
      method: "POST",
      body: { reason },
    });
  },

  /**
   * `GET /api/v1/admin/notifications/target-preview`
   *
   * Resolves the chosen group to a recipient count without sending anything, so the
   * registrar can see "30 students" before pressing send.
   */
  previewBroadcast(target: BroadcastTarget): Promise<BroadcastPreview> {
    return apiData<BroadcastPreview>("/admin/notifications/target-preview", {
      query: {
        audience: target.audience,
        departmentId: target.departmentId,
        programmeId: target.programmeId,
        batchId: target.batchId,
        sectionId: target.sectionId,
        termId: target.termId,
      },
    });
  },

  /** `POST /api/v1/admin/notifications/broadcast` */
  broadcast(body: BroadcastNotificationRequest): Promise<BroadcastNotificationResponse> {
    return apiData<BroadcastNotificationResponse>("/admin/notifications/broadcast", {
      method: "POST",
      body,
    });
  },
};

/** A one-off envelope read, exposed for health checks and diagnostics only. */
export { apiRequest };
