import { z } from "zod";

import { attendanceStatusSchema } from "./common/enums.js";
import { calendarDateSchema, instantSchema, objectIdSchema } from "./common/primitives.js";
import { namedRefOptionalSchema } from "./common/dto.js";
import { attendancePolicySchema } from "./settings.js";
import { attendanceRecoverySchema, attendanceStandingSchema } from "./attendance.js";
import { studentAssessmentResultSchema } from "./assessments.js";
import { announcementDtoSchema } from "./announcements.js";



export const studentDashboardSubjectSchema = z.object({
  offeringId: objectIdSchema,
  courseCode: z.string(),
  courseTitle: z.string(),
  credits: z.number(),
  instructors: z.array(z.string()),
  conducted: z.number().int().min(0),
  attended: z.number().int().min(0),
  percentage: z.number().min(0).max(100).nullable(),
  requiredPercentage: z.number().min(0).max(100),
  standing: attendanceStandingSchema,
  classesNeededToRecover: z.number().int().min(0).nullable(),
  internalTotal: z.number().min(0).nullable(),
  internalMaximum: z.number().min(0).nullable(),
  internalComplete: z.boolean(),
});
export type StudentDashboardSubject = z.infer<typeof studentDashboardSubjectSchema>;

export const studentDashboardSchema = z.object({
  student: z.object({
    id: objectIdSchema,
    fullName: z.string(),
    enrollmentNumber: z.string(),
    photoUrl: z.string().nullable(),
  }),
  context: z.object({
    programme: namedRefOptionalSchema,
    batch: namedRefOptionalSchema,
    section: namedRefOptionalSchema,
    department: namedRefOptionalSchema,
    term: namedRefOptionalSchema,
    termPeriod: z.object({ startDate: calendarDateSchema, endDate: calendarDateSchema }).nullable(),
  }),
  attendance: z
    .object({
      conducted: z.number().int().min(0),
      present: z.number().int().min(0),
      absent: z.number().int().min(0),
      late: z.number().int().min(0),
      excused: z.number().int().min(0),
      attended: z.number().int().min(0),
      missed: z.number().int().min(0),
      percentage: z.number().min(0).max(100).nullable(),
      requiredPercentage: z.number().min(0).max(100),
      standing: attendanceStandingSchema,
      recovery: attendanceRecoverySchema,
    })
    .nullable(),
  subjects: z.array(studentDashboardSubjectSchema),
  shortfallSubjects: z.array(studentDashboardSubjectSchema),
  recentResults: z.array(
    studentAssessmentResultSchema.extend({
      courseCode: z.string(),
      courseTitle: z.string(),
      offeringId: objectIdSchema,
    }),
  ),
  announcements: z.array(announcementDtoSchema),
  notifications: z.object({
    unread: z.number().int().min(0),
  }),
  policy: attendancePolicySchema,
  generatedAt: instantSchema,
  cached: z.boolean(),
});
export type StudentDashboard = z.infer<typeof studentDashboardSchema>;


export const facultyAssignmentCardSchema = z.object({
  offeringId: objectIdSchema,
  courseCode: z.string(),
  courseTitle: z.string(),
  sectionName: z.string(),
  batchId: objectIdSchema.nullable(),
  batchName: z.string(),
  termName: z.string(),
  role: z.string(),
  credits: z.number(),
  enrolledStudents: z.number().int().min(0),
  attendance: z.object({
    sessionsHeld: z.number().int().min(0),
    draftSessions: z.number().int().min(0),
    lastSessionDate: calendarDateSchema.nullable(),
    pendingSessionIds: z.array(objectIdSchema),
  }),
  assessments: z.object({
    total: z.number().int().min(0),
    draft: z.number().int().min(0),
    published: z.number().int().min(0),
    incomplete: z.number().int().min(0),
  }),
  classAttendancePercentage: z.number().min(0).max(100).nullable(),
  studentsBelowThreshold: z.number().int().min(0),
});
export type FacultyAssignmentCard = z.infer<typeof facultyAssignmentCardSchema>;

export const facultyActivityEntrySchema = z.object({
  id: z.string(),
  kind: z.enum(["attendance_submitted", "attendance_drafted", "marks_saved", "published"]),
  description: z.string(),
  offeringId: objectIdSchema.nullable(),
  courseCode: z.string().nullable(),
  at: instantSchema,
});
export type FacultyActivityEntry = z.infer<typeof facultyActivityEntrySchema>;

export const facultyDashboardSchema = z.object({
  faculty: z.object({
    id: objectIdSchema,
    fullName: z.string(),
    employeeCode: z.string(),
    photoUrl: z.string().nullable(),
  }),
  context: z.object({
    department: namedRefOptionalSchema,
    term: namedRefOptionalSchema,
  }),
  assignments: z.array(facultyAssignmentCardSchema),
  totals: z.object({
    activeOfferings: z.number().int().min(0),
    distinctSections: z.number().int().min(0),
    enrolledStudents: z.number().int().min(0),
    pendingAttendanceSessions: z.number().int().min(0),
    draftAssessments: z.number().int().min(0),
    incompleteAssessments: z.number().int().min(0),
    studentsBelowThreshold: z.number().int().min(0),
  }),
  pendingAttendance: z.array(
    z.object({
      sessionId: objectIdSchema,
      offeringId: objectIdSchema,
      courseCode: z.string(),
      sectionName: z.string(),
      date: calendarDateSchema,
      slot: z.string(),
    }),
  ),
  draftAssessments: z.array(
    z.object({
      assessmentId: objectIdSchema,
      offeringId: objectIdSchema,
      courseCode: z.string(),
      title: z.string(),
      type: z.string(),
      ungradedCount: z.number().int().min(0),
      updatedAt: instantSchema,
    }),
  ),
  recentActivity: z.array(facultyActivityEntrySchema),
  announcements: z.array(announcementDtoSchema),
  notifications: z.object({ unread: z.number().int().min(0) }),
  generatedAt: instantSchema,
  cached: z.boolean(),
});
export type FacultyDashboard = z.infer<typeof facultyDashboardSchema>;


export const adminDashboardSchema = z.object({
  counts: z.object({
    students: z.number().int().min(0),
    faculty: z.number().int().min(0),
    departments: z.number().int().min(0),
    programmes: z.number().int().min(0),
    sections: z.number().int().min(0),
    activeOfferings: z.number().int().min(0),
    courses: z.number().int().min(0),
  }),
  term: namedRefOptionalSchema,
  workflow: z.object({
    pendingCorrectionRequests: z.number().int().min(0),
    draftAssessments: z.number().int().min(0),
    unsubmittedAttendanceSessions: z.number().int().min(0),
    failingJobs: z.number().int().min(0),
  }),
  attendance: z.object({
    institutionPercentage: z.number().min(0).max(100).nullable(),
    studentsBelowThreshold: z.number().int().min(0),
    subjectsBelowThreshold: z.number().int().min(0),
  }),
  recentAudit: z.array(
    z.object({
      id: z.string(),
      action: z.string(),
      actionLabel: z.string(),
      actorName: z.string().nullable(),
      at: instantSchema,
      resourceType: z.string(),
    }),
  ),
  generatedAt: instantSchema,
  cached: z.boolean(),
});
export type AdminDashboard = z.infer<typeof adminDashboardSchema>;

export const attendanceDistributionSchema = z.object({
  status: attendanceStatusSchema,
  count: z.number().int().min(0),
  percentage: z.number().min(0).max(100),
});
