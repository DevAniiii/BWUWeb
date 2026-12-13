import { Schema, model } from "mongoose";

import { COLLECTIONS, actorFields, archiveFields, baseSchemaOptions , type ActorFields, type ArchiveFields, type TimestampFields, type Types} from "../../infra/db/schema-conventions.js";

/**
 * Academic structure collections.
 *
 * The hierarchy is deliberately explicit — department → programme → batch →
 * section, and academic year → term — rather than collapsed into one "class"
 * document, because each level answers a different question and is edited by a
 * different administrator at a different time of year. Attendance and marks never
 * reference these records directly; they reference a *course offering*, which is
 * the join of a course definition with a term and a section.
 *
 * Every collection shares `archiveFields`: structural records are archived, never
 * deleted, so a transcript that spans a curriculum revision can still resolve the
 * programme and section a student actually belonged to.
 *
 * Index rationale is stated next to each declaration and follows
 * `docs/architecture/indexing-strategy.md`.
 */

// ————————————————————————————— Department —————————————————————————————

export interface DepartmentFields extends ArchiveFields, ActorFields, TimestampFields {
  code: string;
  name: string;
  shortName: string | null;
  headFacultyId: Types.ObjectId | null;
}

const departmentSchemaDefinition = new Schema<DepartmentFields>(
  {
    code: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      minlength: 2,
      maxlength: 16,
    },
    name: { type: String, required: true, trim: true, minlength: 3, maxlength: 160 },
    shortName: { type: String, default: null, trim: true, maxlength: 40 },
    /** Reference to the User account of the head of department. */
    headFacultyId: { type: "ObjectId", ref: "User", default: null },
    ...archiveFields,
    ...actorFields,
  },
  baseSchemaOptions,
);

// `code` is the human identifier quoted on every report; two departments sharing
// it would make the reports ambiguous, so uniqueness is a database guarantee.
departmentSchemaDefinition.index({ code: 1 }, { unique: true, name: "uniq_code" });
// Administrator list: "active departments, alphabetically" is the default view.
departmentSchemaDefinition.index({ status: 1, name: 1 }, { name: "status_name" });

export const DepartmentModel = model<DepartmentFields>("Department", departmentSchemaDefinition, COLLECTIONS.departments);

// ————————————————————————————— Programme —————————————————————————————

export interface ProgrammeFields extends ArchiveFields, ActorFields, TimestampFields {
  code: string;
  name: string;
  shortName: string | null;
  departmentId: Types.ObjectId;
  durationYears: number;
  totalTerms: number | null;
}

const programmeSchemaDefinition = new Schema<ProgrammeFields>(
  {
    code: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      minlength: 2,
      maxlength: 24,
    },
    name: { type: String, required: true, trim: true, minlength: 3, maxlength: 160 },
    shortName: { type: String, default: null, trim: true, maxlength: 40 },
    departmentId: { type: "ObjectId", ref: "Department", required: true },
    durationYears: { type: Number, required: true, min: 1, max: 8 },
    /** Null when the programme does not define a fixed term count. */
    totalTerms: { type: Number, default: null, min: 1, max: 16 },
    ...archiveFields,
    ...actorFields,
  },
  baseSchemaOptions,
);

programmeSchemaDefinition.index({ code: 1 }, { unique: true, name: "uniq_code" });
// "Programmes offered by this department" — the drill-down on the department screen.
// The compound key also serves a status-only query through the prefix rule.
programmeSchemaDefinition.index({ departmentId: 1, status: 1 }, { name: "department_status" });

export const ProgrammeModel = model<ProgrammeFields>("Programme", programmeSchemaDefinition, COLLECTIONS.programmes);

// ————————————————————————————— Academic year —————————————————————————————

export interface AcademicYearFields extends ArchiveFields, TimestampFields {
  code: string;
  name: string;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
}

const academicYearSchemaDefinition = new Schema<AcademicYearFields>(
  {
    code: { type: String, required: true, trim: true, minlength: 4, maxlength: 16 },
    name: { type: String, required: true, trim: true, minlength: 4, maxlength: 60 },
    /** Calendar day in `YYYY-MM-DD`, interpreted in the institution's timezone. */
    startDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    endDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    /**
     * The institutional session currently in progress. "At most one" is enforced
     * by the service inside a transaction (`ensureSingleCurrent`); the partial
     * unique index is the last-resort guard against two concurrent promotions.
     */
    isCurrent: { type: Boolean, required: true, default: false },
    ...archiveFields,
  },
  baseSchemaOptions,
);

academicYearSchemaDefinition.index({ code: 1 }, { unique: true, name: "uniq_code" });
// Partial unique: only documents whose `isCurrent` is true participate, so the
// countless historical rows with `isCurrent: false` do not collide.
academicYearSchemaDefinition.index(
  { isCurrent: 1 },
  { unique: true, partialFilterExpression: { isCurrent: true }, name: "uniq_current" },
);
// Academic-year pickers are rendered newest first.
academicYearSchemaDefinition.index({ startDate: -1 }, { name: "start_desc" });

export const AcademicYearModel = model<AcademicYearFields>("AcademicYear", academicYearSchemaDefinition, COLLECTIONS.academicYears);

// ————————————————————————————— Academic term —————————————————————————————

export interface AcademicTermFields extends ArchiveFields, TimestampFields {
  academicYearId: Types.ObjectId;
  code: string;
  name: string;
  sequence: number;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
}

const academicTermSchemaDefinition = new Schema<AcademicTermFields>(
  {
    academicYearId: { type: "ObjectId", ref: "AcademicYear", required: true },
    code: { type: String, required: true, trim: true, minlength: 2, maxlength: 24 },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    /** Ordinal inside the year: 1 for Odd, 2 for Even, and so on. */
    sequence: { type: Number, required: true, min: 1, max: 12 },
    startDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    endDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    isCurrent: { type: Boolean, required: true, default: false },
    ...archiveFields,
  },
  baseSchemaOptions,
);

// A term code is only meaningful inside its year: "Odd" recurs every year.
academicTermSchemaDefinition.index(
  { academicYearId: 1, code: 1 },
  { unique: true, name: "uniq_year_code" },
);
// Exactly one term is current institution-wide; see the academic-year note.
academicTermSchemaDefinition.index(
  { isCurrent: 1 },
  { unique: true, partialFilterExpression: { isCurrent: true }, name: "uniq_current" },
);
// Ordered term list inside one year.
academicTermSchemaDefinition.index({ academicYearId: 1, sequence: 1 }, { name: "year_sequence" });

export const AcademicTermModel = model<AcademicTermFields>("AcademicTerm", academicTermSchemaDefinition, COLLECTIONS.academicTerms);

// ————————————————————————————— Batch —————————————————————————————

export interface BatchFields extends ArchiveFields, TimestampFields {
  code: string;
  name: string;
  programmeId: Types.ObjectId;
  admissionYear: number;
  expectedGraduationYear: number | null;
}

const batchSchemaDefinition = new Schema<BatchFields>(
  {
    code: { type: String, required: true, trim: true, minlength: 2, maxlength: 32 },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    programmeId: { type: "ObjectId", ref: "Programme", required: true },
    admissionYear: { type: Number, required: true, min: 1900, max: 2200 },
    expectedGraduationYear: { type: Number, default: null, min: 1900, max: 2300 },
    ...archiveFields,
  },
  baseSchemaOptions,
);

batchSchemaDefinition.index({ code: 1 }, { unique: true, name: "uniq_code" });
// One intake per programme per year. Duplicating it would split a cohort across
// two "2023 batches" and silently halve every section's roster.
batchSchemaDefinition.index(
  { programmeId: 1, admissionYear: 1 },
  { unique: true, name: "uniq_programme_intake" },
);

export const BatchModel = model<BatchFields>("Batch", batchSchemaDefinition, COLLECTIONS.batches);

// ————————————————————————————— Section —————————————————————————————

export interface SectionFields extends ArchiveFields, TimestampFields {
  batchId: Types.ObjectId;
  code: string;
  name: string;
  capacity: number | null;
  advisorFacultyId: Types.ObjectId | null;
  programmeId: Types.ObjectId;
}

const sectionSchemaDefinition = new Schema<SectionFields>(
  {
    batchId: { type: "ObjectId", ref: "Batch", required: true },
    // One character is valid: single-letter section codes are the norm.
    code: { type: String, required: true, trim: true, minlength: 1, maxlength: 32 },
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 60 },
    capacity: { type: Number, default: null, min: 1, max: 2000 },
    /** Faculty adviser for the section; a User account, not a profile record. */
    advisorFacultyId: { type: "ObjectId", ref: "User", default: null },
    /**
     * Denormalised from the batch so that section lists and roster lookups never
     * need to join through `batches`. The service derives it server-side from the
     * batch and refuses a client-supplied value.
     */
    programmeId: { type: "ObjectId", ref: "Programme", required: true },
    ...archiveFields,
  },
  baseSchemaOptions,
);

// Section codes are unique inside their batch ("A" exists in every batch).
sectionSchemaDefinition.index({ batchId: 1, code: 1 }, { unique: true, name: "uniq_batch_code" });
// "Sections of this programme" — the drill-down used when placing a student.
sectionSchemaDefinition.index({ programmeId: 1, status: 1 }, { name: "programme_status" });
// "Sections advised by this faculty member" — the adviser's own screen.
sectionSchemaDefinition.index({ advisorFacultyId: 1 }, { name: "advisor" });

export const SectionModel = model<SectionFields>("Section", sectionSchemaDefinition, COLLECTIONS.sections);
