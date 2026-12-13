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



export type LoginBody = z.input<typeof loginRequestSchema>;
export type ChangePasswordBody = z.input<typeof changePasswordRequestSchema>;
export type ForgotPasswordBody = z.input<typeof forgotPasswordRequestSchema>;
export type ResetPasswordBody = z.input<typeof resetPasswordRequestSchema>;
export type UpdateOwnProfileBody = z.input<typeof updateOwnProfileRequestSchema>;
export type ChangeEmailBody = z.input<typeof changeEmailRequestSchema>;

export const authApi = {
  login(body: LoginBody): Promise<SessionResponse> {
    return apiData<SessionResponse>("/auth/login", { method: "POST", body });
  },

  logout(): Promise<{ success: true }> {
    return apiData<{ success: true }>("/auth/logout", { method: "POST" });
  },

  session(options: Pick<RequestOptions, "signal"> = {}): Promise<SessionResponse> {
    return apiData<SessionResponse>("/auth/session", options);
  },

  changePassword(body: ChangePasswordBody): Promise<SessionResponse> {
    return apiData<SessionResponse>("/auth/password/change", { method: "POST", body });
  },

  forgotPassword(body: ForgotPasswordBody): Promise<{ accepted: true; message: string }> {
    return apiData<{ accepted: true; message: string }>("/auth/password/forgot", {
      method: "POST",
      body,
    });
  },

  resetPassword(body: ResetPasswordBody): Promise<{ success: true }> {
    return apiData<{ success: true }>("/auth/password/reset", { method: "POST", body });
  },

  revokeAllSessions(): Promise<{ revoked: number }> {
    return apiData<{ revoked: number }>("/auth/sessions/revoke-all", { method: "POST" });
  },
};


export const meApi = {
  account(options: Pick<RequestOptions, "signal"> = {}): Promise<AccountDto> {
    return apiData<AccountDto>("/me", options);
  },

  updateProfile(body: UpdateOwnProfileBody): Promise<AccountDto> {
    return apiData<AccountDto>("/me", { method: "PATCH", body });
  },

  changeEmail(body: ChangeEmailBody): Promise<{ email: string }> {
    return apiData<{ email: string }>("/me/email", { method: "POST", body });
  },

  sessions(options: Pick<RequestOptions, "signal"> = {}): Promise<AuthSessionDto[]> {
    return apiData<AuthSessionDto[]>("/me/sessions", options);
  },

  revokeSession(sessionId: string): Promise<{ revoked: number }> {
    return apiData<{ revoked: number }>(`/me/sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    });
  },
};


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
  summary(
    params: { termId?: string | undefined } = {},
    options: Pick<RequestOptions, "signal"> = {},
  ): Promise<AttendanceSummary> {
    return apiData<AttendanceSummary>("/me/attendance/summary", {
      query: { termId: params.termId },
      ...options,
    });
  },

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


export const assessmentsApi = {
  student(
    params: { termId?: string | undefined; courseOfferingId?: string | undefined } = {},
    options: Pick<RequestOptions, "signal"> = {},
  ): Promise<StudentAssessmentsResponse> {
    return apiData<StudentAssessmentsResponse>("/me/assessments", {
      query: { termId: params.termId, courseOfferingId: params.courseOfferingId },
      ...options,
    });
  },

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


export const coursesApi = {
  list(
    query: { page?: number; pageSize?: number; search?: string; departmentId?: string; status?: string } = {},
    options: Pick<RequestOptions, "signal"> = {},
  ): Promise<Paginated<CourseDto>> {
    return apiPaginated<CourseDto>("/courses", { query, ...options });
  },

  listOfferings(
    query: { page?: number; pageSize?: number; termId?: string; sectionId?: string; status?: string } = {},
    options: Pick<RequestOptions, "signal"> = {},
  ): Promise<Paginated<CourseOfferingDto>> {
    return apiPaginated<CourseOfferingDto>("/course-offerings", { query, ...options });
  },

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

  markRead(announcementIds: readonly string[]): Promise<MarkReadResult> {
    return apiData<MarkReadResult>("/announcements/read", {
      method: "POST",
      body: { announcementIds: [...announcementIds] },
    });
  },
};


export interface NotificationFilters {
  readonly page?: number | undefined;
  readonly pageSize?: number | undefined;
  readonly unreadOnly?: boolean | undefined;
  readonly type?: string | undefined;
  readonly sortBy?: "createdAt" | "priority" | undefined;
}

export const notificationsApi = {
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

  unreadCount(options: Pick<RequestOptions, "signal"> = {}): Promise<NotificationUnreadCount> {
    return apiData<NotificationUnreadCount>("/me/notifications/count", options);
  },

  markRead(
    notificationIds?: readonly string[],
  ): Promise<{ updated: number; unread: number }> {
    return apiData<{ updated: number; unread: number }>("/me/notifications/read", {
      method: "POST",
      body: notificationIds === undefined ? {} : { notificationIds: [...notificationIds] },
    });
  },
};


export const dashboardApi = {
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


export const facultyApi = {
  monitoring(range: { from?: string; to?: string; status?: string } = {}): Promise<FacultyMonitoring> {
    return apiData<FacultyMonitoring>("/faculty/monitoring", { query: range });
  },

  dashboard(options: Pick<RequestOptions, "signal"> = {}): Promise<FacultyDashboard> {
    return apiData<FacultyDashboard>("/faculty/dashboard", options);
  },

  roster(offeringId: string, options: Pick<RequestOptions, "signal"> = {}): Promise<OfferingRoster> {
    return apiData<OfferingRoster>(
      `/course-offerings/${encodeURIComponent(offeringId)}/roster`,
      options,
    );
  },

  session(sessionId: string, options: Pick<RequestOptions, "signal"> = {}): Promise<AttendanceSessionDetail> {
    return apiData<AttendanceSessionDetail>(
      `/attendance/sessions/${encodeURIComponent(sessionId)}`,
      options,
    );
  },

  saveRoster(body: SaveAttendanceRequest, idempotencyKey: string): Promise<AttendanceSessionDetail> {
    return apiData<AttendanceSessionDetail>("/attendance/records", {
      method: "POST",
      body,
      idempotencyKey,
    });
  },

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

  cancelSession(sessionId: string, reason: string): Promise<AttendanceSessionDto> {
    return apiData<AttendanceSessionDto>(
      `/attendance/sessions/${encodeURIComponent(sessionId)}/cancel`,
      { method: "POST", body: { reason } },
    );
  },

  assessments(
    filters: { courseOfferingId?: string; state?: string; incompleteOnly?: boolean; page?: number; pageSize?: number } = {},
  ): Promise<Paginated<AssessmentDefinitionDto>> {
    return apiPaginated<AssessmentDefinitionDto>("/assessments", { query: filters });
  },

  marksGrid(assessmentId: string, options: Pick<RequestOptions, "signal"> = {}): Promise<MarksGrid> {
    return apiData<MarksGrid>(`/assessments/${encodeURIComponent(assessmentId)}/results`, options);
  },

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

  publish(assessmentId: string, body: PublishAssessmentRequest, idempotencyKey: string): Promise<PublishAssessmentResponse> {
    return apiData<PublishAssessmentResponse>(
      `/assessments/${encodeURIComponent(assessmentId)}/publish`,
      { method: "POST", body, idempotencyKey },
    );
  },

  createAssessment(body: CreateAssessmentRequest): Promise<AssessmentDefinitionDto> {
    return apiData<AssessmentDefinitionDto>("/assessments", { method: "POST", body });
  },

  attendanceReport(offeringId: string, options: Pick<RequestOptions, "signal"> = {}): Promise<CourseAttendanceReport> {
    return apiData<CourseAttendanceReport>(
      `/reports/attendance/offering/${encodeURIComponent(offeringId)}`,
      options,
    );
  },

  assessmentReport(offeringId: string, options: Pick<RequestOptions, "signal"> = {}): Promise<CourseAssessmentReport> {
    return apiData<CourseAssessmentReport>(
      `/reports/assessment/offering/${encodeURIComponent(offeringId)}`,
      options,
    );
  },
};


export const adminApi = {
  dashboard(options: Pick<RequestOptions, "signal"> = {}): Promise<AdminDashboard> {
    return apiData<AdminDashboard>("/admin/dashboard", options);
  },

  students(query: { page?: number; pageSize?: number; search?: string; programmeId?: string; sectionId?: string; status?: string } = {}): Promise<Paginated<StudentProfileDto>> {
    return apiPaginated<StudentProfileDto>("/admin/students", { query });
  },

  faculty(query: { page?: number; pageSize?: number; search?: string; departmentId?: string } = {}): Promise<Paginated<FacultyProfileDto>> {
    return apiPaginated<FacultyProfileDto>("/admin/faculty", { query });
  },

  structure(options: Pick<RequestOptions, "signal"> = {}): Promise<AcademicStructureTree> {
    return apiData<AcademicStructureTree>("/academic/structure", options);
  },

  auditLogs(query: { page?: number; pageSize?: number; action?: string; resourceType?: string; search?: string } = {}): Promise<Paginated<AuditLogDto>> {
    return apiPaginated<AuditLogDto>("/audit-logs", { query });
  },

  settings(options: Pick<RequestOptions, "signal"> = {}): Promise<InstitutionalSettingsDto> {
    return apiData<InstitutionalSettingsDto>("/settings", options);
  },
};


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

  archive(kind: string, id: string, reason: string): Promise<{ id: string; status: string }> {
    return apiData(`/${kind}/${encodeURIComponent(id)}/archive`, {
      method: "POST",
      body: { reason },
    });
  },
};


export const communicationApi = {
  list(
    query: { page?: number; pageSize?: number; includeDrafts?: boolean; search?: string } = {},
  ): Promise<Paginated<AnnouncementDto>> {
    return apiPaginated<AnnouncementDto>("/announcements", { query });
  },

  create(body: CreateAnnouncementRequest): Promise<AnnouncementDto> {
    return apiData<AnnouncementDto>("/announcements", { method: "POST", body });
  },

  publish(id: string): Promise<AnnouncementDto> {
    return apiData<AnnouncementDto>(`/announcements/${encodeURIComponent(id)}/publish`, {
      method: "POST",
      body: {},
    });
  },

  archive(id: string, reason: string): Promise<AnnouncementDto> {
    return apiData<AnnouncementDto>(`/announcements/${encodeURIComponent(id)}/archive`, {
      method: "POST",
      body: { reason },
    });
  },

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

  broadcast(body: BroadcastNotificationRequest): Promise<BroadcastNotificationResponse> {
    return apiData<BroadcastNotificationResponse>("/admin/notifications/broadcast", {
      method: "POST",
      body,
    });
  },
};

export { apiRequest };
