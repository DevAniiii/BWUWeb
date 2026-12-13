import type {
  AcademicTermDto,
  AcademicYearDto,
  BatchDto,
  DepartmentDto,
  NamedRefDto,
  ProgrammeDto,
  SectionDto,
} from "@ams/contracts";

import { requireIso, toCalendarDate, toId, toNamedRef } from "../../infra/serialisation.js";

/**
 * Academic structure document → DTO mapping.
 *
 * Documents are never serialised directly: this layer is the allow-list of fields
 * that may cross the network, so a field added to a schema for internal use stays
 * internal until it is deliberately added here too. Named references are rendered
 * from a *populated* document when one was provided and fall back to the raw
 * identifier otherwise, which is why every ref-bearing DTO field is nullable.
 */

/** Minimal structural view of a populated reference (department, programme, batch…). */
export interface RefSource {
  readonly _id?: unknown;
  readonly code?: unknown;
  readonly name?: unknown;
}

/**
 * A faculty reference. The same slot may be populated from `users` (which carries
 * `name`) or from `faculty_profiles` (which carries `fullName`/`employeeCode`), so
 * both shapes are normalised here instead of at each call site.
 */
export function toFacultyRef(value: unknown): NamedRefDto | null {
  if (!value || typeof value !== "object") return null;
  const doc = value as {
    _id?: unknown;
    name?: unknown;
    fullName?: unknown;
    employeeCode?: unknown;
    code?: unknown;
  };
  const id = toId(doc._id ?? value);
  if (!id) return null;
  const code =
    typeof doc.employeeCode === "string"
      ? doc.employeeCode
      : typeof doc.code === "string"
        ? doc.code
        : id.slice(-6).toUpperCase();
  const name = typeof doc.fullName === "string" ? doc.fullName : typeof doc.name === "string" ? doc.name : "";
  return { id, code, name };
}

function named(value: unknown): NamedRefDto | null {
  return toNamedRef(value);
}

export interface DepartmentSource {
  readonly _id: unknown;
  readonly code: string;
  readonly name: string;
  readonly shortName?: string | null;
  readonly headFacultyId?: unknown;
  readonly status: string;
  readonly createdAt?: Date;
  readonly updatedAt?: Date;
}

export function serialiseDepartment(doc: DepartmentSource): DepartmentDto {
  return {
    id: toId(doc._id),
    code: doc.code,
    name: doc.name,
    shortName: doc.shortName ?? null,
    head: toFacultyRef(doc.headFacultyId),
    status: doc.status as DepartmentDto["status"],
    createdAt: requireIso(doc.createdAt),
    updatedAt: requireIso(doc.updatedAt),
  };
}

export interface ProgrammeSource {
  readonly _id: unknown;
  readonly code: string;
  readonly name: string;
  readonly shortName?: string | null;
  readonly departmentId?: unknown;
  readonly durationYears: number;
  readonly totalTerms?: number | null;
  readonly status: string;
  readonly createdAt?: Date;
  readonly updatedAt?: Date;
}

export function serialiseProgramme(doc: ProgrammeSource): ProgrammeDto {
  return {
    id: toId(doc._id),
    code: doc.code,
    name: doc.name,
    shortName: doc.shortName ?? null,
    department: named(doc.departmentId),
    durationYears: doc.durationYears,
    totalTerms: doc.totalTerms ?? null,
    status: doc.status as ProgrammeDto["status"],
    createdAt: requireIso(doc.createdAt),
    updatedAt: requireIso(doc.updatedAt),
  };
}

export interface AcademicYearSource {
  readonly _id: unknown;
  readonly code: string;
  readonly name: string;
  readonly startDate: Date | string;
  readonly endDate: Date | string;
  readonly isCurrent: boolean;
  readonly status: string;
  readonly createdAt?: Date;
  readonly updatedAt?: Date;
}

export function serialiseAcademicYear(doc: AcademicYearSource): AcademicYearDto {
  return {
    id: toId(doc._id),
    code: doc.code,
    name: doc.name,
    startDate: toCalendarDate(doc.startDate) ?? String(doc.startDate),
    endDate: toCalendarDate(doc.endDate) ?? String(doc.endDate),
    isCurrent: doc.isCurrent,
    status: doc.status as AcademicYearDto["status"],
    createdAt: requireIso(doc.createdAt),
    updatedAt: requireIso(doc.updatedAt),
  };
}

export interface AcademicTermSource {
  readonly _id: unknown;
  readonly academicYearId?: unknown;
  readonly code: string;
  readonly name: string;
  readonly sequence: number;
  readonly startDate: Date | string;
  readonly endDate: Date | string;
  readonly isCurrent: boolean;
  readonly status: string;
  readonly createdAt?: Date;
  readonly updatedAt?: Date;
}

export function serialiseAcademicTerm(doc: AcademicTermSource): AcademicTermDto {
  return {
    id: toId(doc._id),
    code: doc.code,
    name: doc.name,
    academicYear: named(doc.academicYearId),
    sequence: doc.sequence,
    startDate: toCalendarDate(doc.startDate) ?? String(doc.startDate),
    endDate: toCalendarDate(doc.endDate) ?? String(doc.endDate),
    isCurrent: doc.isCurrent,
    status: doc.status as AcademicTermDto["status"],
    createdAt: requireIso(doc.createdAt),
    updatedAt: requireIso(doc.updatedAt),
  };
}

export interface BatchSource {
  readonly _id: unknown;
  readonly code: string;
  readonly name: string;
  readonly programmeId?: unknown;
  readonly admissionYear: number;
  readonly expectedGraduationYear?: number | null;
  readonly status: string;
  readonly createdAt?: Date;
  readonly updatedAt?: Date;
}

export function serialiseBatch(doc: BatchSource): BatchDto {
  return {
    id: toId(doc._id),
    code: doc.code,
    name: doc.name,
    programme: named(doc.programmeId),
    admissionYear: doc.admissionYear,
    expectedGraduationYear: doc.expectedGraduationYear ?? null,
    status: doc.status as BatchDto["status"],
    createdAt: requireIso(doc.createdAt),
    updatedAt: requireIso(doc.updatedAt),
  };
}

export interface SectionSource {
  readonly _id: unknown;
  readonly code: string;
  readonly name: string;
  readonly batchId?: unknown;
  readonly programmeId?: unknown;
  readonly capacity?: number | null;
  readonly advisorFacultyId?: unknown;
  readonly status: string;
  readonly createdAt?: Date;
  readonly updatedAt?: Date;
}

/**
 * `studentCount` is computed by the API from `student_profiles` rather than
 * stored, so it is passed in explicitly — a section document alone cannot answer
 * "how full is this section?" without risking a stale denormalised number.
 */
export function serialiseSection(doc: SectionSource, studentCount = 0): SectionDto {
  return {
    id: toId(doc._id),
    code: doc.code,
    name: doc.name,
    batch: named(doc.batchId),
    programme: named(doc.programmeId),
    capacity: doc.capacity ?? null,
    advisor: toFacultyRef(doc.advisorFacultyId),
    studentCount,
    status: doc.status as SectionDto["status"],
    createdAt: requireIso(doc.createdAt),
    updatedAt: requireIso(doc.updatedAt),
  };
}
