import { z } from "zod";

import { calendarDateSchema, instantSchema, listQuerySchema, objectIdSchema } from "./common/primitives.js";
import { userRefSchema } from "./common/dto.js";

/**
 * Audit log contracts.
 *
 * The log is append-oriented: entries are created by the application and are
 * never updated or deleted through the API. Veracity matters more than
 * completeness, so an entry records what actually changed (a field-level diff),
 * who did it, from where, and the correlation identifier that ties it to the
 * request that caused it.
 *
 * Secrets are excluded by construction: services pass an explicit allow-listed
 * snapshot to the audit writer, and the writer additionally redacts any key whose
 * name looks credential-like. See docs/architecture/security-model.md.
 */

export const AUDIT_ACTIONS = [
  "auth.login_succeeded",
  "auth.login_failed",
  "auth.logout",
  "auth.session_revoked",
  "auth.password_changed",
  "auth.password_reset_requested",
  "auth.password_reset_completed",
  "user.created",
  "user.updated",
  "user.status_changed",
  "user.permissions_changed",
  "user.password_reset_by_admin",
  "academic_structure.created",
  "academic_structure.updated",
  "academic_structure.archived",
  "timetable.created",
  "timetable.updated",
  "timetable.archived",
  "timetable.occurrence_cancelled",
  "timetable.occurrence_rescheduled",
  "timetable.calendar_changed",
  "monitoring.pass_executed",
  "course.created",
  "course.updated",
  "course.archived",
  "offering.created",
  "offering.updated",
  "offering.archived",
  "faculty_assignment.created",
  "faculty_assignment.ended",
  "enrolment.created",
  "enrolment.dropped",
  "attendance.session_created",
  "attendance.roster_drafted",
  "attendance.roster_submitted",
  "attendance.record_corrected",
  "attendance.session_cancelled",
  "attendance.session_reopened",
  "assessment.created",
  "assessment.updated",
  "assessment.archived",
  "assessment.results_saved",
  "assessment.published",
  "assessment.unpublished",
  "assessment.result_corrected",
  "announcement.created",
  "announcement.updated",
  "announcement.published",
  "announcement.archived",
  "correction.requested",
  "correction.approved",
  "correction.rejected",
  "correction.withdrawn",
  "settings.updated",
  "permissions.role_updated",
  "import.previewed",
  "import.committed",
  "import.failed",
  "job.retried",
  "job.cancelled",
  "data.exported",
] as const;

export const auditActionSchema = z.enum(AUDIT_ACTIONS);
export type AuditAction = z.infer<typeof auditActionSchema>;

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  "timetable.created": "Class added to the timetable",
  "timetable.updated": "Class timetable changed",
  "timetable.archived": "Class removed from the timetable",
  "timetable.occurrence_cancelled": "Class cancelled",
  "timetable.occurrence_rescheduled": "Class rescheduled",
  "timetable.calendar_changed": "Academic calendar changed",
  "monitoring.pass_executed": "Attendance monitoring executed",
  "auth.login_succeeded": "Signed in",
  "auth.login_failed": "Failed sign-in",
  "auth.logout": "Signed out",
  "auth.session_revoked": "Sessions revoked",
  "auth.password_changed": "Password changed",
  "auth.password_reset_requested": "Password reset requested",
  "auth.password_reset_completed": "Password reset completed",
  "user.created": "Account created",
  "user.updated": "Account updated",
  "user.status_changed": "Account status changed",
  "user.permissions_changed": "Account permissions changed",
  "user.password_reset_by_admin": "Password reset by administrator",
  "academic_structure.created": "Academic record created",
  "academic_structure.updated": "Academic record updated",
  "academic_structure.archived": "Academic record archived",
  "course.created": "Course created",
  "course.updated": "Course updated",
  "course.archived": "Course archived",
  "offering.created": "Course offering created",
  "offering.updated": "Course offering updated",
  "offering.archived": "Course offering archived",
  "faculty_assignment.created": "Faculty assigned",
  "faculty_assignment.ended": "Faculty assignment ended",
  "enrolment.created": "Students enrolled",
  "enrolment.dropped": "Enrolment dropped",
  "attendance.session_created": "Attendance session created",
  "attendance.roster_drafted": "Attendance draft saved",
  "attendance.roster_submitted": "Attendance submitted",
  "attendance.record_corrected": "Attendance corrected",
  "attendance.session_cancelled": "Class cancelled",
  "attendance.session_reopened": "Attendance session reopened",
  "assessment.created": "Assessment created",
  "assessment.updated": "Assessment updated",
  "assessment.archived": "Assessment archived",
  "assessment.results_saved": "Marks saved",
  "assessment.published": "Results published",
  "assessment.unpublished": "Publication withdrawn",
  "assessment.result_corrected": "Mark corrected",
  "announcement.created": "Announcement created",
  "announcement.updated": "Announcement updated",
  "announcement.published": "Announcement published",
  "announcement.archived": "Announcement archived",
  "correction.requested": "Correction requested",
  "correction.approved": "Correction approved",
  "correction.rejected": "Correction rejected",
  "correction.withdrawn": "Correction withdrawn",
  "settings.updated": "Institutional settings updated",
  "permissions.role_updated": "Role permissions updated",
  "import.previewed": "Import validated",
  "import.committed": "Import committed",
  "import.failed": "Import failed",
  "job.retried": "Job retried",
  "job.cancelled": "Job cancelled",
  "data.exported": "Data exported",
};

export const auditChangeSchema = z.object({
  field: z.string(),
  before: z.unknown(),
  after: z.unknown(),
});

export const auditLogDtoSchema = z.object({
  id: objectIdSchema,
  action: auditActionSchema,
  actionLabel: z.string(),
  actor: userRefSchema.nullable(),
  /** Preserved even if the account is later removed, for accountability. */
  actorRole: z.string().nullable(),
  resourceType: z.string(),
  resourceId: objectIdSchema.nullable(),
  resourceLabel: z.string().nullable(),
  changes: z.array(auditChangeSchema),
  reason: z.string().nullable(),
  requestId: z.string().nullable(),
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  at: instantSchema,
});
export type AuditLogDto = z.infer<typeof auditLogDtoSchema>;

export const listAuditLogsQuerySchema = listQuerySchema.extend({
  sortBy: z.enum(["at"]).default("at"),
  action: auditActionSchema.optional(),
  actorUserId: objectIdSchema.optional(),
  resourceType: z.string().max(64).optional(),
  resourceId: objectIdSchema.optional(),
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
  /** Full-text search across resource labels and reasons. */
  requestId: z.string().max(64).optional(),
});
export type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuerySchema>;
