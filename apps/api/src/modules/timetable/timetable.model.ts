import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import {
  COLLECTIONS,
  actorFields,
  archiveFields,
  baseSchemaOptions,
  type ActorFields,
  type ArchiveFields,
  type TimestampFields,
} from "../../infra/db/schema-conventions.js";

export interface TimetableEntryFields extends ActorFields, TimestampFields, ArchiveFields {
  courseOfferingId: Types.ObjectId;
  courseId: Types.ObjectId;
  sectionId: Types.ObjectId;
  programmeId: Types.ObjectId;
  termId: Types.ObjectId;
  facultyUserId: Types.ObjectId;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  period: string;
  effectiveFrom: Date;
  effectiveTo: Date;
  room: string | null;
}

const timetableEntrySchema = new Schema<TimetableEntryFields>(
  {
    courseOfferingId: { type: "ObjectId", ref: "CourseOffering", required: true },
    courseId: { type: "ObjectId", ref: "Course", required: true },
    sectionId: { type: "ObjectId", ref: "Section", required: true },
    programmeId: { type: "ObjectId", ref: "Programme", required: true },
    termId: { type: "ObjectId", ref: "AcademicTerm", required: true },
    facultyUserId: { type: "ObjectId", ref: "User", required: true },
    dayOfWeek: { type: Number, required: true, min: 0, max: 6 },
    startTime: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    endTime: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    period: { type: String, required: true, trim: true, maxlength: 12 },
    effectiveFrom: { type: Date, required: true },
    effectiveTo: { type: Date, required: true },
    room: { type: String, default: null, trim: true, maxlength: 60 },
    ...actorFields,
    ...archiveFields,
  },
  { ...baseSchemaOptions, collection: COLLECTIONS.timetableEntries },
);

timetableEntrySchema.index(
  { sectionId: 1, termId: 1, dayOfWeek: 1, period: 1 },
  { unique: true, name: "uniq_section_slot", partialFilterExpression: { status: "active" } },
);
timetableEntrySchema.index({ facultyUserId: 1, dayOfWeek: 1, termId: 1 }, { name: "faculty_day" });
timetableEntrySchema.index({ termId: 1, dayOfWeek: 1, status: 1 }, { name: "term_day_status" });
timetableEntrySchema.index({ courseOfferingId: 1, dayOfWeek: 1 }, { name: "offering_day" });
timetableEntrySchema.index({ sectionId: 1, status: 1 }, { name: "section_status" });

export type TimetableEntryDocument = HydratedDocument<TimetableEntryFields>;
export const TimetableEntryModel = model<TimetableEntryFields>(
  "TimetableEntry",
  timetableEntrySchema,
);

export interface CalendarEntryFields extends ActorFields, TimestampFields {
  date: Date;
  name: string;
  kind: "holiday" | "non_working" | "exam" | "event";
  scope: "institution" | "department" | "programme";
  scopeRefId: Types.ObjectId | null;
  suspendsClasses: boolean;
  academicTermId: Types.ObjectId | null;
  note: string | null;
}

const calendarEntrySchema = new Schema<CalendarEntryFields>(
  {
    date: { type: Date, required: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    kind: {
      type: String,
      required: true,
      enum: ["holiday", "non_working", "exam", "event"],
      default: "holiday",
    },
    scope: {
      type: String,
      required: true,
      enum: ["institution", "department", "programme"],
      default: "institution",
    },
    scopeRefId: { type: "ObjectId", default: null },
    suspendsClasses: { type: Boolean, required: true, default: true },
    academicTermId: { type: "ObjectId", ref: "AcademicTerm", default: null },
    note: { type: String, default: null, trim: true, maxlength: 500 },
    ...actorFields,
  },
  { ...baseSchemaOptions, collection: COLLECTIONS.calendarEntries },
);

calendarEntrySchema.index({ date: 1, scope: 1 }, { name: "date_scope" });
calendarEntrySchema.index({ date: 1, suspendsClasses: 1 }, { name: "date_suspends" });
calendarEntrySchema.index(
  { date: 1, scope: 1, scopeRefId: 1 },
  { unique: true, name: "uniq_calendar_day" },
);

export type CalendarEntryDocument = HydratedDocument<CalendarEntryFields>;
export const CalendarEntryModel = model<CalendarEntryFields>(
  "CalendarEntry",
  calendarEntrySchema,
);