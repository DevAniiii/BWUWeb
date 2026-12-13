import type {
  AssessmentScheme,
  CourseDto,
  CourseOfferingDto,
  FacultyAssignmentRole,
  UserRefDto,
} from "@ams/contracts";

import { requireIso, toId, toNamedRef, toUserRef } from "../../infra/serialisation.js";

/**
 * Course and offering document → DTO mapping.
 *
 * The only subtlety is that an offering embeds references to six other collections
 * and, for display, needs both the identifier and a label. Refs are rendered from a
 * populated document when one was supplied and fall back to `null`; the serialiser
 * never performs a query itself, so a list of a hundred offerings cannot turn into a
 * hundred extra round trips.
 */

export interface CourseSource {
  readonly _id: unknown;
  readonly code: string;
  readonly title: string;
  readonly description?: string | null;
  readonly departmentId?: unknown;
  readonly credits: number;
  readonly courseType: string;
  readonly contactHoursPerWeek?: number | null;
  readonly status: string;
  readonly createdAt?: Date;
  readonly updatedAt?: Date;
}

/** `offeringCount` is aggregated, not stored, so it is supplied by the caller. */
export function serialiseCourse(doc: CourseSource, offeringCount = 0): CourseDto {
  return {
    id: toId(doc._id),
    code: doc.code,
    title: doc.title,
    description: doc.description ?? null,
    department: toNamedRef(doc.departmentId),
    credits: doc.credits,
    courseType: doc.courseType as CourseDto["courseType"],
    contactHoursPerWeek: doc.contactHoursPerWeek ?? null,
    status: doc.status as CourseDto["status"],
    offeringCount,
    createdAt: requireIso(doc.createdAt),
    updatedAt: requireIso(doc.updatedAt),
  };
}

export interface OfferingInstructor {
  readonly assignmentId: string;
  readonly faculty: UserRefDto | null;
  readonly role: FacultyAssignmentRole;
  readonly assignedAt: Date | string;
}

export interface CourseOfferingSource {
  readonly _id: unknown;
  readonly courseId?: unknown;
  readonly termId?: unknown;
  readonly sectionId?: unknown;
  readonly batchId?: unknown;
  readonly programmeId?: unknown;
  readonly departmentId?: unknown;
  readonly mode: string;
  readonly credits: number;
  readonly enrolledCount?: number | null;
  readonly assessmentSchemeOverride?: AssessmentScheme | null;
  readonly attendancePolicyOverrideId?: unknown;
  readonly status: string;
  readonly createdAt?: Date;
  readonly updatedAt?: Date;
}

/** Reads a `title` off a populated course document for the DTO's `courseTitle`. */
function courseTitleOf(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const doc = value as { title?: unknown; name?: unknown };
  if (typeof doc.title === "string") return doc.title;
  if (typeof doc.name === "string") return doc.name;
  return "";
}

export function serialiseCourseOffering(
  doc: CourseOfferingSource,
  instructors: readonly OfferingInstructor[] = [],
): CourseOfferingDto {
  const course = toNamedRef(doc.courseId);
  return {
    id: toId(doc._id),
    course,
    // When a ref was not populated the code is still useful; the title cannot be
    // recovered without a second query, so it degrades to the code rather than
    // issuing one per row.
    courseTitle: courseTitleOf(doc.courseId) || (course?.code ?? ""),
    credits: doc.credits,
    mode: doc.mode as CourseOfferingDto["mode"],
    term: toNamedRef(doc.termId),
    section: toNamedRef(doc.sectionId),
    batch: toNamedRef(doc.batchId),
    programme: toNamedRef(doc.programmeId),
    department: toNamedRef(doc.departmentId),
    instructors: instructors
      .filter((entry) => entry.faculty !== null)
      .map((entry) => ({
        assignmentId: entry.assignmentId,
        faculty: entry.faculty as UserRefDto,
        role: entry.role,
        assignedAt: requireIso(entry.assignedAt),
      })),
    enrolledCount: doc.enrolledCount ?? 0,
    assessmentSchemeOverride: doc.assessmentSchemeOverride ?? null,
    attendancePolicyOverrideId: toIdOrNullValue(doc.attendancePolicyOverrideId),
    status: doc.status as CourseOfferingDto["status"],
    createdAt: requireIso(doc.createdAt),
    updatedAt: requireIso(doc.updatedAt),
  };
}

function toIdOrNullValue(value: unknown): string | null {
  const id = toId(value);
  return id.length === 0 ? null : id;
}

/** Convenience for services that already hold a populated user/faculty document. */
export { toUserRef };
