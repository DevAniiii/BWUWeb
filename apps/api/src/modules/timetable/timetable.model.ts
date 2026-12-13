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

/**
 * The weekly timetable.
 *
 * ## A timetable entry is a rule, not a class
 *
 * One entry means "CSE301 is taught to BTCS 23-A by this faculty member, on Tuesdays at
 * 11:30–12:30, while the term is running". It is not a record of a class that happened.
 * That distinction is the reason `class_occurrences` exists separately: an occurrence is
 * one concrete instance on one date, and it is what attendance and reminders reference.
 *
 * Keeping them apart is what makes the historical record safe. If attendance pointed at a
 * timetable entry, moving the class to Wednesday next week would silently rewrite which day
 * the students were marked present for last week. Instead each occurrence is generated once
 * and then owns its own date, and an edit to the rule only affects occurrences that have
 * not yet happened.
 *
 * ## Why `period` and the times are both stored
 *
 * The period ("P4") is what students and faculty say out loud and what the notice boards
 * show. The clock times are what the monitoring service compares against `now`. Storing
 * only the period would require a second lookup to know when P4 ends; storing only the
 * times would lose the human label. Both are kept, with the period as the uniqueness
 * tiebreaker so two legitimate periods on one day can coexist.
 */
export interface TimetableEntryFields extends ActorFields, TimestampFields, ArchiveFields {
  courseOfferingId: Types.ObjectId;
  /** Denormalised so section and faculty views filter without a join. */
  courseId: Types.ObjectId;
  sectionId: Types.ObjectId;
  programmeId: Types.ObjectId;
  termId: Types.ObjectId;
  facultyUserId: Types.ObjectId;
  /** 0 = Sunday … 6 = Saturday, matching `Date.getDay()`. */
  dayOfWeek: number;
  /** "HH:mm" in the institution timezone. */
  startTime: string;
  endTime: string;
  /** "P1"…"P8": the human label and the duplicate-session tiebreaker. */
  period: string;
  /** The term-relative window in which the rule applies, as "YYYY-MM-DD". */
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

/**
 * Two rules that would produce the same class at the same moment must not both exist.
 *
 * The unique index is on the *slot* — section, day, period and the term — because that is
 * what makes a class physically impossible to run twice. It is not on the offering, so a
 * subject taught twice on one day in different periods is perfectly legal, which is the
 * "multiple legitimate classes for the same subject on the same day" requirement.
 *
 * Faculty and room conflicts are checked in the service rather than by an index, because a
 * conflict depends on *overlapping* time ranges and an index can only express equality.
 */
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

/**
 * Non-working days.
 *
 * ## Why this is a collection and not a list in settings
 *
 * A holiday has an identity, a name, a scope and an author. Storing them as an array inside
 * a singleton settings document would make "who cancelled 15 August and why" unanswerable,
 * and would force a whole-document rewrite to add one date. A collection gives each day its
 * own record and its own audit trail.
 *
 * ## Scope
 *
 * A holiday may apply to the whole institution or to one department or programme — a
 * departmental foundation-day holiday should not excuse another department's classes. The
 * scope is a pair of fields rather than a polymorphic reference so the monitoring query can
 * index it.
 */
export interface CalendarEntryFields extends ActorFields, TimestampFields {
  date: Date;
  name: string;
  kind: "holiday" | "non_working" | "exam" | "event";
  scope: "institution" | "department" | "programme";
  scopeRefId: Types.ObjectId | null;
  /** Teaching is suspended for the whole day when true. */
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
/**
 * One record per calendar day per scope: re-adding a holiday should update the reason
 * rather than create a second, contradictory row.
 */
calendarEntrySchema.index(
  { date: 1, scope: 1, scopeRefId: 1 },
  { unique: true, name: "uniq_calendar_day" },
);

export type CalendarEntryDocument = HydratedDocument<CalendarEntryFields>;
export const CalendarEntryModel = model<CalendarEntryFields>(
  "CalendarEntry",
  calendarEntrySchema,
);