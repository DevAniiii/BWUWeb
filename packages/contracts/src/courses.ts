import { z } from "zod";

import {
  enrolmentStatusSchema,
  facultyAssignmentRoleSchema,
  recordStatusSchema,
} from "./common/enums.js";
import { booleanQueryParamSchema, instantSchema, listQuerySchema, objectIdSchema, reasonSchema } from "./common/primitives.js";
import { namedRefOptionalSchema, timestampsSchema, userRefSchema } from "./common/dto.js";
import { assessmentSchemeSchema } from "./settings.js";

/**
 * Course, offering, faculty-assignment and enrolment contracts.
 *
 * The central modelling decision is the split between a **course definition** and
 * a **course offering**:
 *
 *   Course definition  — "CSE201 Data Structures", 4 credits, reusable forever.
 *   Course offering    — "CSE201 for B.Tech CSE 2023, Section A, Odd 2025",
 *                        taught by a specific faculty member to a specific roster.
 *
 * Attendance sessions, assessment definitions and results all reference the
 * *offering*. That is what makes it possible to teach the same subject to four
 * sections in the same term with different instructors, different rosters and
 * independent marks, while still reporting the subject identically on every
 * student's records. Storing marks against the course definition instead would
 * make that impossible without a schema change.
 */

// ————————————————————————————— Course definition —————————————————————————————

export const COURSE_TYPES = ["theory", "practical", "project", "tutorial"] as const;
export const courseTypeSchema = z.enum(COURSE_TYPES);

export const courseDtoSchema = z.object({
  id: objectIdSchema,
  code: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  department: namedRefOptionalSchema,
  credits: z.number().min(0).max(30),
  courseType: courseTypeSchema,
  /** Aggregate teaching hours per term, used for timetable planning only. */
  contactHoursPerWeek: z.number().min(0).max(40).nullable(),
  status: recordStatusSchema,
  offeringCount: z.number().int().min(0),
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type CourseDto = z.infer<typeof courseDtoSchema>;

export const createCourseRequestSchema = z.object({
  code: z.string().trim().min(2).max(24).toUpperCase(),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(2000).optional(),
  departmentId: objectIdSchema,
  credits: z.coerce.number().min(0).max(30),
  courseType: courseTypeSchema.default("theory"),
  contactHoursPerWeek: z.coerce.number().min(0).max(40).nullable().optional(),
});
export const updateCourseRequestSchema = createCourseRequestSchema.partial();

// ————————————————————————————— Course offering —————————————————————————————

/**
 * How a student is expected to attend. Recorded on the offering because the same
 * subject may be taught as a lecture to one section and a lab to another.
 */
export const offeringModeSchema = z.enum(["lecture", "lab", "tutorial", "project"]);
export type OfferingMode = z.infer<typeof offeringModeSchema>;

export const courseOfferingDtoSchema = z.object({
  id: objectIdSchema,
  course: namedRefOptionalSchema,
  courseTitle: z.string(),
  credits: z.number(),
  mode: offeringModeSchema,
  term: namedRefOptionalSchema,
  section: namedRefOptionalSchema,
  batch: namedRefOptionalSchema,
  programme: namedRefOptionalSchema,
  department: namedRefOptionalSchema,
  /** Faculty currently assigned, most senior first. */
  instructors: z.array(
    z.object({
      assignmentId: objectIdSchema,
      faculty: userRefSchema,
      role: facultyAssignmentRoleSchema,
      assignedAt: instantSchema,
    }),
  ),
  enrolledCount: z.number().int().min(0),
  /** Offering-level override of the institutional assessment scheme, if any. */
  assessmentSchemeOverride: assessmentSchemeSchema.nullable(),
  attendancePolicyOverrideId: objectIdSchema.nullable(),
  status: recordStatusSchema,
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type CourseOfferingDto = z.infer<typeof courseOfferingDtoSchema>;

export const createCourseOfferingRequestSchema = z
  .object({
    courseId: objectIdSchema,
    termId: objectIdSchema,
    sectionId: objectIdSchema,
    mode: offeringModeSchema.default("lecture"),
    credits: z.coerce.number().min(0).max(30).optional(),
    assessmentSchemeOverride: assessmentSchemeSchema.nullable().optional(),
    attendancePolicyOverrideId: objectIdSchema.nullable().optional(),
    /** Optional convenience: assign instructors in the same request. */
    facultyAssignments: z
      .array(
        z.object({
          facultyUserId: objectIdSchema,
          role: facultyAssignmentRoleSchema.default("primary"),
        }),
      )
      .max(10)
      .optional(),
  })
  .refine(
    (value) =>
      !value.facultyAssignments ||
      new Set(value.facultyAssignments.map((a) => a.role)).size ===
        value.facultyAssignments.length,
    { message: "Only one instructor may hold each role on an offering", path: ["facultyAssignments"] },
  );
export type CreateCourseOfferingRequest = z.infer<typeof createCourseOfferingRequestSchema>;

export const updateCourseOfferingRequestSchema = z
  .object({
    mode: offeringModeSchema.optional(),
    credits: z.coerce.number().min(0).max(30).optional(),
    assessmentSchemeOverride: assessmentSchemeSchema.nullable().optional(),
    attendancePolicyOverrideId: objectIdSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No changes supplied" });
export type UpdateCourseOfferingRequest = z.infer<typeof updateCourseOfferingRequestSchema>;

export const COURSE_SORT_FIELDS = ["createdAt", "updatedAt", "code", "title", "credits"] as const;
export const OFFERING_SORT_FIELDS = ["createdAt", "updatedAt"] as const;

export const listCoursesQuerySchema = listQuerySchema.extend({
  sortBy: z.enum(COURSE_SORT_FIELDS).default("code"),
  sortDir: z.enum(["asc", "desc"]).default("asc"),
  departmentId: objectIdSchema.optional(),
  courseType: courseTypeSchema.optional(),
  status: recordStatusSchema.optional(),
});
export type ListCoursesQuery = z.infer<typeof listCoursesQuerySchema>;

export const listCourseOfferingsQuerySchema = listQuerySchema.extend({
  sortBy: z.enum(OFFERING_SORT_FIELDS).default("createdAt"),
  termId: objectIdSchema.optional(),
  sectionId: objectIdSchema.optional(),
  programmeId: objectIdSchema.optional(),
  courseId: objectIdSchema.optional(),
  facultyUserId: objectIdSchema.optional(),
  status: recordStatusSchema.optional(),
  /** Restrict to offerings the caller is personally assigned to teach. */
  mine: booleanQueryParamSchema.default(false),
});
export type ListCourseOfferingsQuery = z.infer<typeof listCourseOfferingsQuerySchema>;

// ————————————————————————————— Faculty assignment —————————————————————————————

export const facultyAssignmentDtoSchema = z.object({
  id: objectIdSchema,
  offering: z.object({
    id: objectIdSchema,
    courseCode: z.string(),
    courseTitle: z.string(),
    termName: z.string(),
    sectionName: z.string(),
  }),
  faculty: userRefSchema,
  facultyDepartment: namedRefOptionalSchema,
  role: facultyAssignmentRoleSchema,
  assignedAt: instantSchema,
  assignedBy: userRefSchema.nullable(),
  isActive: z.boolean(),
  createdAt: instantSchema,
});
export type FacultyAssignmentDto = z.infer<typeof facultyAssignmentDtoSchema>;

export const createFacultyAssignmentRequestSchema = z.object({
  courseOfferingId: objectIdSchema,
  facultyUserId: objectIdSchema,
  role: facultyAssignmentRoleSchema.default("primary"),
  /** Replaces an existing holder of the same role after confirmation. */
  replaceExisting: z.boolean().default(false),
});
export type CreateFacultyAssignmentRequest = z.infer<typeof createFacultyAssignmentRequestSchema>;

export const endFacultyAssignmentRequestSchema = z.object({
  reason: reasonSchema,
  effectiveFrom: instantSchema.optional(),
});
export type EndFacultyAssignmentRequest = z.infer<typeof endFacultyAssignmentRequestSchema>;

export const listFacultyAssignmentsQuerySchema = listQuerySchema.extend({
  termId: objectIdSchema.optional(),
  courseOfferingId: objectIdSchema.optional(),
  facultyUserId: objectIdSchema.optional(),
  departmentId: objectIdSchema.optional(),
  role: facultyAssignmentRoleSchema.optional(),
  activeOnly: booleanQueryParamSchema.default(true),
});
export type ListFacultyAssignmentsQuery = z.infer<typeof listFacultyAssignmentsQuerySchema>;

// ————————————————————————————— Enrolment —————————————————————————————

export const enrolmentDtoSchema = z.object({
  id: objectIdSchema,
  student: z.object({
    id: objectIdSchema,
    enrollmentNumber: z.string(),
    fullName: z.string(),
    sectionName: z.string().nullable(),
  }),
  offering: z.object({
    id: objectIdSchema,
    courseCode: z.string(),
    courseTitle: z.string(),
    termName: z.string(),
    sectionName: z.string(),
  }),
  status: enrolmentStatusSchema,
  enrolledAt: instantSchema,
  enrolledBy: userRefSchema.nullable(),
  droppedAt: instantSchema.nullable(),
  dropReason: z.string().nullable(),
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type EnrolmentDto = z.infer<typeof enrolmentDtoSchema>;

/**
 * Bulk enrolment accepts either explicit student identifiers or "every active
 * student in this section", which is how a registrar actually works. The API
 * resolves the section to its members server-side inside a transaction and
 * reports how many were newly created, already present, or skipped.
 */
export const createEnrolmentsRequestSchema = z
  .object({
    courseOfferingId: objectIdSchema,
    studentUserIds: z.array(objectIdSchema).max(2000).optional(),
    /** Enrol every active student currently placed in the offering's section. */
    enrollWholeSection: z.boolean().default(false),
  })
  .refine((value) => value.enrollWholeSection || (value.studentUserIds?.length ?? 0) > 0, {
    message: "Select students or enrol the whole section",
  });
export type CreateEnrolmentsRequest = z.infer<typeof createEnrolmentsRequestSchema>;

export const enrolmentMutationResultSchema = z.object({
  created: z.number().int().min(0),
  alreadyEnrolled: z.number().int().min(0),
  skipped: z.array(z.object({ studentUserId: objectIdSchema, reason: z.string() })),
  total: z.number().int().min(0),
});
export type EnrolmentMutationResult = z.infer<typeof enrolmentMutationResultSchema>;

export const dropEnrolmentsRequestSchema = z.object({
  enrolmentIds: z.array(objectIdSchema).min(1).max(2000),
  reason: reasonSchema,
});
export type DropEnrolmentsRequest = z.infer<typeof dropEnrolmentsRequestSchema>;

export const listEnrolmentsQuerySchema = listQuerySchema.extend({
  courseOfferingId: objectIdSchema.optional(),
  studentUserId: objectIdSchema.optional(),
  programmeId: objectIdSchema.optional(),
  sectionId: objectIdSchema.optional(),
  termId: objectIdSchema.optional(),
  status: enrolmentStatusSchema.optional(),
});
export type ListEnrolmentsQuery = z.infer<typeof listEnrolmentsQuerySchema>;

/**
 * Faculty roster for attendance and marks entry. Purpose-built and deliberately
 * narrow: it returns exactly the fields those screens render plus the enrolment
 * identifier needed to write records, and it verifies the caller is assigned to
 * the offering before returning anything.
 */
export const offeringRosterQuerySchema = z.object({
  includeDropped: booleanQueryParamSchema.default(false),
  search: z.string().trim().max(120).optional(),
});

export const rosterEntrySchema = z.object({
  enrolmentId: objectIdSchema,
  studentUserId: objectIdSchema,
  enrollmentNumber: z.string(),
  fullName: z.string(),
  photoUrl: z.string().nullable(),
  sectionName: z.string().nullable(),
  status: enrolmentStatusSchema,
  /** Roll number within the section, used for stable ordering. */
  rollNumber: z.string().nullable(),
});
export type RosterEntry = z.infer<typeof rosterEntrySchema>;

export const offeringRosterSchema = z.object({
  offering: z.object({
    id: objectIdSchema,
    courseCode: z.string(),
    courseTitle: z.string(),
    termName: z.string(),
    sectionName: z.string(),
    credits: z.number(),
  }),
  students: z.array(rosterEntrySchema),
  total: z.number().int().min(0),
  generatedAt: instantSchema,
});
export type OfferingRoster = z.infer<typeof offeringRosterSchema>;

export { timestampsSchema };
