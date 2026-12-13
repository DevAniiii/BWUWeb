import { z } from "zod";


export const USER_ROLES = ["student", "faculty", "admin"] as const;
export const userRoleSchema = z.enum(USER_ROLES);
export type UserRole = z.infer<typeof userRoleSchema>;

export const ACCOUNT_STATUSES = ["active", "invited", "suspended", "locked"] as const;
export const accountStatusSchema = z.enum(ACCOUNT_STATUSES);
export type AccountStatus = z.infer<typeof accountStatusSchema>;

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  active: "Active",
  invited: "Invitation pending",
  suspended: "Suspended",
  locked: "Locked",
};

export const ATTENDANCE_STATUSES = ["present", "absent", "late", "excused"] as const;
export const attendanceStatusSchema = z.enum(ATTENDANCE_STATUSES);
export type AttendanceStatus = z.infer<typeof attendanceStatusSchema>;

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  present: "Present",
  absent: "Absent",
  late: "Late",
  excused: "Excused",
};

export const SESSION_STATUSES = ["held", "cancelled"] as const;
export const sessionStatusSchema = z.enum(SESSION_STATUSES);
export type SessionStatus = z.infer<typeof sessionStatusSchema>;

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

export const ASSESSMENT_STATES = ["draft", "published", "archived"] as const;
export const assessmentStateSchema = z.enum(ASSESSMENT_STATES);
export type AssessmentState = z.infer<typeof assessmentStateSchema>;

export const ASSESSMENT_STATE_LABELS: Record<AssessmentState, string> = {
  draft: "Draft",
  published: "Published",
  archived: "Archived",
};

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
  "attendance_reminder",
  "attendance_digest",
] as const;
export const notificationTypeSchema = z.enum(NOTIFICATION_TYPES);

export const REMINDER_STAGES = ["first", "second", "daily"] as const;
export const reminderStageSchema = z.enum(REMINDER_STAGES);
export type ReminderStage = z.infer<typeof reminderStageSchema>;
export type NotificationType = z.infer<typeof notificationTypeSchema>;

export const NOTIFICATION_PRIORITIES = ["low", "normal", "high"] as const;
export const notificationPrioritySchema = z.enum(NOTIFICATION_PRIORITIES);
export type NotificationPriority = z.infer<typeof notificationPrioritySchema>;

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

export const SORT_DIRECTIONS = ["asc", "desc"] as const;
export const sortDirectionSchema = z.enum(SORT_DIRECTIONS);
export type SortDirection = z.infer<typeof sortDirectionSchema>;
