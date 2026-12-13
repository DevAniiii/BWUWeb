import { z } from "zod";

/**
 * Canonical enumerations for the academic domain.
 *
 * These are declared once here and consumed by the API, the web client and the
 * worker so that a status written by one process can never be rejected by
 * another. Every enum is exported both as a Zod schema (for validation at the
 * network boundary) and as a plain `readonly` tuple (for rendering selects,
 * badge maps and iteration) — keeping those two representations in one place is
 * what prevents UI labels from drifting away from persisted values.
 */

/** Primary application roles. Resource *scope* is enforced separately. */
export const USER_ROLES = ["student", "faculty", "admin"] as const;
export const userRoleSchema = z.enum(USER_ROLES);
export type UserRole = z.infer<typeof userRoleSchema>;

/**
 * Account lifecycle. `invited` accounts exist but cannot authenticate until a
 * password is set; `locked` is applied automatically by the login throttle.
 */
export const ACCOUNT_STATUSES = ["active", "invited", "suspended", "locked"] as const;
export const accountStatusSchema = z.enum(ACCOUNT_STATUSES);
export type AccountStatus = z.infer<typeof accountStatusSchema>;

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  active: "Active",
  invited: "Invitation pending",
  suspended: "Suspended",
  locked: "Locked",
};

/** Per-student mark recorded against a single attendance session. */
export const ATTENDANCE_STATUSES = ["present", "absent", "late", "excused"] as const;
export const attendanceStatusSchema = z.enum(ATTENDANCE_STATUSES);
export type AttendanceStatus = z.infer<typeof attendanceStatusSchema>;

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  present: "Present",
  absent: "Absent",
  late: "Late",
  excused: "Excused",
};

/**
 * A session is either held or cancelled. Cancellation is a property of the
 * *session*, never of an individual student's record: a cancelled class is not
 * counted for any student, which is why it cannot be modelled as a fifth
 * attendance status.
 */
export const SESSION_STATUSES = ["held", "cancelled"] as const;
export const sessionStatusSchema = z.enum(SESSION_STATUSES);
export type SessionStatus = z.infer<typeof sessionStatusSchema>;

/**
 * Draft/held lifecycle of an attendance session's record set.
 * `draft` means the roster was saved but the faculty member has not submitted,
 * so the sessions do not yet contribute to attendance percentages.
 */
export const SESSION_SUBMISSION_STATES = ["draft", "submitted"] as const;
export const sessionSubmissionStateSchema = z.enum(SESSION_SUBMISSION_STATES);
export type SessionSubmissionState = z.infer<typeof sessionSubmissionStateSchema>;

export const ASSESSMENT_TYPES = ["ct1", "ct2", "assignment"] as const;
export const assessmentTypeSchema = z.enum(ASSESSMENT_TYPES);
export type AssessmentType = z.infer<typeof assessmentTypeSchema>;

export const ASSESSMENT_TYPE_LABELS: Record<AssessmentType, string> = {
  ct1: "Class Test 1",
  ct2: "Class Test 2",
  assignment: "Assignment",
};

export const ASSESSMENT_TYPE_SHORT_LABELS: Record<AssessmentType, string> = {
  ct1: "CT-1",
  ct2: "CT-2",
  assignment: "Assignment",
};

/**
 * Publication state of an assessment definition. This is deliberately separate
 * from any per-student outcome: an assessment can be published while an
 * individual student is marked absent or has not submitted.
 */
export const ASSESSMENT_STATES = ["draft", "published", "archived"] as const;
export const assessmentStateSchema = z.enum(ASSESSMENT_STATES);
export type AssessmentState = z.infer<typeof assessmentStateSchema>;

export const ASSESSMENT_STATE_LABELS: Record<AssessmentState, string> = {
  draft: "Draft",
  published: "Published",
  archived: "Archived",
};

/**
 * Per-student outcome for an assessment.
 *
 * `graded` is the only state that carries a mark. The other three exist so the
 * application never has to represent "we do not know yet" as a zero: a missing
 * mark and an awarded zero are different academic facts and the institution
 * treats them differently when computing internal totals.
 */
export const RESULT_STATUSES = ["graded", "absent", "not_submitted", "not_graded"] as const;
export const resultStatusSchema = z.enum(RESULT_STATUSES);
export type ResultStatus = z.infer<typeof resultStatusSchema>;

export const RESULT_STATUS_LABELS: Record<ResultStatus, string> = {
  graded: "Graded",
  absent: "Absent",
  not_submitted: "Not submitted",
  not_graded: "Not graded",
};

export const ENROLMENT_STATUSES = ["active", "dropped", "completed"] as const;
export const enrolmentStatusSchema = z.enum(ENROLMENT_STATUSES);
export type EnrolmentStatus = z.infer<typeof enrolmentStatusSchema>;

export const FACULTY_ASSIGNMENT_ROLES = ["primary", "co_faculty"] as const;
export const facultyAssignmentRoleSchema = z.enum(FACULTY_ASSIGNMENT_ROLES);
export type FacultyAssignmentRole = z.infer<typeof facultyAssignmentRoleSchema>;

export const FACULTY_ASSIGNMENT_ROLE_LABELS: Record<FacultyAssignmentRole, string> = {
  primary: "Primary instructor",
  co_faculty: "Co-instructor",
};

/** Lifecycle shared by academic structure records that must never be deleted. */
export const RECORD_STATUSES = ["active", "archived"] as const;
export const recordStatusSchema = z.enum(RECORD_STATUSES);
export type RecordStatus = z.infer<typeof recordStatusSchema>;

export const CORRECTION_RESOURCE_TYPES = ["attendance_record", "assessment_result"] as const;
export const correctionResourceTypeSchema = z.enum(CORRECTION_RESOURCE_TYPES);
export type CorrectionResourceType = z.infer<typeof correctionResourceTypeSchema>;

export const CORRECTION_STATUSES = ["pending", "approved", "rejected", "withdrawn"] as const;
export const correctionStatusSchema = z.enum(CORRECTION_STATUSES);
export type CorrectionStatus = z.infer<typeof correctionStatusSchema>;

export const CORRECTION_STATUS_LABELS: Record<CorrectionStatus, string> = {
  pending: "Pending review",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

export const ANNOUNCEMENT_STATES = ["draft", "published", "archived"] as const;
export const announcementStateSchema = z.enum(ANNOUNCEMENT_STATES);
export type AnnouncementState = z.infer<typeof announcementStateSchema>;

export const ANNOUNCEMENT_PRIORITIES = ["normal", "important", "urgent"] as const;
export const announcementPrioritySchema = z.enum(ANNOUNCEMENT_PRIORITIES);
export type AnnouncementPriority = z.infer<typeof announcementPrioritySchema>;

/**
 * Audience scoping. An announcement targets the institution, one role, or a
 * specific academic scope. `scopeType` and `scopeId` are validated together so
 * an audience of `programme` always has a programme identifier attached.
 */
export const ANNOUNCEMENT_AUDIENCES = [
  "institution",
  "students",
  "faculty",
  "administrators",
] as const;
export const announcementAudienceSchema = z.enum(ANNOUNCEMENT_AUDIENCES);
export type AnnouncementAudience = z.infer<typeof announcementAudienceSchema>;

export const ANNOUNCEMENT_SCOPE_TYPES = [
  "none",
  "department",
  "programme",
  "batch",
  "section",
  "course_offering",
] as const;
export const announcementScopeTypeSchema = z.enum(ANNOUNCEMENT_SCOPE_TYPES);
export type AnnouncementScopeType = z.infer<typeof announcementScopeTypeSchema>;

export const NOTIFICATION_TYPES = [
  "assessment_published",
  "assessment_corrected",
  "attendance_shortage",
  "attendance_corrected",
  "announcement",
  "correction_update",
  "administrative",
  /** A class has ended and its attendance register has not been submitted. */
  "attendance_reminder",
  /** The daily digest of everything still outstanding. */
  "attendance_digest",
] as const;
export const notificationTypeSchema = z.enum(NOTIFICATION_TYPES);

/**
 * Reminder escalation stages.
 *
 * Cumulative thresholds measured from the *scheduled end* of the class, so the stage is a
 * function of elapsed time rather than of how many times the monitor has run. This is what
 * makes repeated execution idempotent.
 */
export const REMINDER_STAGES = ["first", "second", "daily"] as const;
export const reminderStageSchema = z.enum(REMINDER_STAGES);
export type ReminderStage = z.infer<typeof reminderStageSchema>;
export type NotificationType = z.infer<typeof notificationTypeSchema>;

export const NOTIFICATION_PRIORITIES = ["low", "normal", "high"] as const;
export const notificationPrioritySchema = z.enum(NOTIFICATION_PRIORITIES);
export type NotificationPriority = z.infer<typeof notificationPrioritySchema>;

/**
 * Academic policy scope. Policies are resolved from the most specific scope
 * available, which is how a single course offering can deviate from the
 * institution default without duplicating configuration everywhere.
 */
export const POLICY_SCOPES = ["institution", "programme", "course_offering"] as const;
export const policyScopeSchema = z.enum(POLICY_SCOPES);
export type PolicyScope = z.infer<typeof policyScopeSchema>;

export const JOB_TYPES = [
  "csv_import",
  "report_generation",
  "bulk_notification",
  "attendance_shortage_scan",
  "cache_reconciliation",
  "data_export",
  "maintenance",
] as const;
export const jobTypeSchema = z.enum(JOB_TYPES);
export type JobType = z.infer<typeof jobTypeSchema>;

export const JOB_STATUSES = ["queued", "running", "succeeded", "failed", "cancelled"] as const;
export const jobStatusSchema = z.enum(JOB_STATUSES);
export type JobStatus = z.infer<typeof jobStatusSchema>;

export const IMPORT_KINDS = ["students", "faculty", "enrolments", "faculty_assignments"] as const;
export const importKindSchema = z.enum(IMPORT_KINDS);
export type ImportKind = z.infer<typeof importKindSchema>;

/** Direction of a list sort, shared by every paginated endpoint. */
export const SORT_DIRECTIONS = ["asc", "desc"] as const;
export const sortDirectionSchema = z.enum(SORT_DIRECTIONS);
export type SortDirection = z.infer<typeof sortDirectionSchema>;
