import { Schema, model } from "mongoose";

import { COLLECTIONS, actorFields, archiveFields, baseSchemaOptions , type ActorFields, type ArchiveFields, type TimestampFields, type Types} from "../../infra/db/schema-conventions.js";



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
    headFacultyId: { type: "ObjectId", ref: "User", default: null },
    ...archiveFields,
    ...actorFields,
  },
  baseSchemaOptions,
);

departmentSchemaDefinition.index({ code: 1 }, { unique: true, name: "uniq_code" });
departmentSchemaDefinition.index({ status: 1, name: 1 }, { name: "status_name" });

export const DepartmentModel = model<DepartmentFields>("Department", departmentSchemaDefinition, COLLECTIONS.departments);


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
    totalTerms: { type: Number, default: null, min: 1, max: 16 },
    ...archiveFields,
    ...actorFields,
  },
  baseSchemaOptions,
);

programmeSchemaDefinition.index({ code: 1 }, { unique: true, name: "uniq_code" });
programmeSchemaDefinition.index({ departmentId: 1, status: 1 }, { name: "department_status" });

export const ProgrammeModel = model<ProgrammeFields>("Programme", programmeSchemaDefinition, COLLECTIONS.programmes);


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
    startDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    endDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    isCurrent: { type: Boolean, required: true, default: false },
    ...archiveFields,
  },
  baseSchemaOptions,
);

academicYearSchemaDefinition.index({ code: 1 }, { unique: true, name: "uniq_code" });
academicYearSchemaDefinition.index(
  { isCurrent: 1 },
  { unique: true, partialFilterExpression: { isCurrent: true }, name: "uniq_current" },
);
academicYearSchemaDefinition.index({ startDate: -1 }, { name: "start_desc" });

export const AcademicYearModel = model<AcademicYearFields>("AcademicYear", academicYearSchemaDefinition, COLLECTIONS.academicYears);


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
    sequence: { type: Number, required: true, min: 1, max: 12 },
    startDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    endDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    isCurrent: { type: Boolean, required: true, default: false },
    ...archiveFields,
  },
  baseSchemaOptions,
);

academicTermSchemaDefinition.index(
  { academicYearId: 1, code: 1 },
  { unique: true, name: "uniq_year_code" },
);
academicTermSchemaDefinition.index(
  { isCurrent: 1 },
  { unique: true, partialFilterExpression: { isCurrent: true }, name: "uniq_current" },
);
academicTermSchemaDefinition.index({ academicYearId: 1, sequence: 1 }, { name: "year_sequence" });

export const AcademicTermModel = model<AcademicTermFields>("AcademicTerm", academicTermSchemaDefinition, COLLECTIONS.academicTerms);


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
batchSchemaDefinition.index(
  { programmeId: 1, admissionYear: 1 },
  { unique: true, name: "uniq_programme_intake" },
);

export const BatchModel = model<BatchFields>("Batch", batchSchemaDefinition, COLLECTIONS.batches);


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
    code: { type: String, required: true, trim: true, minlength: 1, maxlength: 32 },
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 60 },
    capacity: { type: Number, default: null, min: 1, max: 2000 },
    advisorFacultyId: { type: "ObjectId", ref: "User", default: null },
    programmeId: { type: "ObjectId", ref: "Programme", required: true },
    ...archiveFields,
  },
  baseSchemaOptions,
);

sectionSchemaDefinition.index({ batchId: 1, code: 1 }, { unique: true, name: "uniq_batch_code" });
sectionSchemaDefinition.index({ programmeId: 1, status: 1 }, { name: "programme_status" });
sectionSchemaDefinition.index({ advisorFacultyId: 1 }, { name: "advisor" });

export const SectionModel = model<SectionFields>("Section", sectionSchemaDefinition, COLLECTIONS.sections);
