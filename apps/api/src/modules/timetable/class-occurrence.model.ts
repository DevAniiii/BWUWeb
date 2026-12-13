import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import {
  COLLECTIONS,
  actorFields,
  baseSchemaOptions,
  type ActorFields,
  type TimestampFields,
} from "../../infra/db/schema-conventions.js";

/**
 * A scheduled class occurrence.
 *
 * ## Why this is a materialised record and not a computed one
 *
 * A recurring timetable entry plus a date is enough to *derive* that a class should happen.
 * It is not enough to remember that it *did* happen on 14 October at 11:30, that it was
 * cancelled, or that attendance was submitted for it — and it cannot carry a stable id that
 * a notification or an attendance session can point at.
 *
 * So occurrences are generated ahead of time from the timetable and then own their own
 * identity. Everything downstream references an occurrence:
 *
 *   - an attendance session records against it,
 *   - a reminder notification names it,
 *   - the monitoring dashboard lists it.
 *
 * ## The property this design protects
 *
 * Editing a timetable entry must never change history. Because occurrences are generated
 * once, an edit to the rule regenerates only occurrences **from today onward**; anything the
 * monitoring service has already classified, or that has attendance against it, is left
 * exactly as it was. A rescheduled class is represented by cancelling the original
 * occurrence and creating its replacement, so the fact that "Tuesday's class was moved to
 * Wednesday" remains visible rather than being rewritten.
 *
 * ## The status field is deliberately narrow
 *
 * `cancelled` and `rescheduled` are stored, because they are facts that cannot be derived:
 * nothing else in the system knows a class was called off. Everything else — upcoming, in
 * progress, awaiting submission, pending, submitted — is **derived at read time** from the
 * clock and the attendance records. Storing those would create two sources of truth that
 * drift the moment a faculty member submits, and the brief explicitly warns against it.
 */
export interface ClassOccurrenceFields extends ActorFields, TimestampFields {
  /** The rule that generated this instance. Null if the rule was later removed. */
  timetableEntryId: Types.ObjectId | null;
  courseOfferingId: Types.ObjectId;
  courseId: Types.ObjectId;
  sectionId: Types.ObjectId;
  programmeId: Types.ObjectId;
  termId: Types.ObjectId;
  facultyUserId: Types.ObjectId;
  /** The calendar day of the class, as a UTC midnight instant. */
  scheduledDate: Date;
  /** "HH:mm" in the institution timezone. */
  scheduledStartTime: string;
  scheduledEndTime: string;
  period: string;
  room: string | null;
  /**
   * Fact fields. `scheduled` is the ordinary case; the other two record a decision that
   * cannot be inferred from anything else.
   */
  state: "scheduled" | "cancelled" | "rescheduled";
  cancelledAt: Date | null;
  cancelledBy: Types.ObjectId | null;
  cancellationReason: string | null;
  /** When rescheduled, the occurrence that replaced this one. */
  rescheduledToId: Types.ObjectId | null;
  /** When this occurrence *is* a replacement, the original it replaced. */
  rescheduledFromId: Types.ObjectId | null;
  /**
   * The attendance session created from this occurrence, if any.
   *
   * Null means attendance has not been started. A session may exist in `draft`, which is
   * emphatically *not* a completed submission — the monitoring service distinguishes the
   * two, because a draft leaves the students' records incomplete.
   */
  attendanceSessionId: Types.ObjectId | null;
}

const classOccurrenceSchema = new Schema<ClassOccurrenceFields>(
  {
    timetableEntryId: { type: "ObjectId", ref: "TimetableEntry", default: null },
    courseOfferingId: { type: "ObjectId", ref: "CourseOffering", required: true },
    courseId: { type: "ObjectId", ref: "Course", required: true },
    sectionId: { type: "ObjectId", ref: "Section", required: true },
    programmeId: { type: "ObjectId", ref: "Programme", required: true },
    termId: { type: "ObjectId", ref: "AcademicTerm", required: true },
    facultyUserId: { type: "ObjectId", ref: "User", required: true },
    scheduledDate: { type: Date, required: true },
    scheduledStartTime: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    scheduledEndTime: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    period: { type: String, required: true, trim: true, maxlength: 12 },
    room: { type: String, default: null, trim: true, maxlength: 60 },
    state: {
      type: String,
      required: true,
      enum: ["scheduled", "cancelled", "rescheduled"],
      default: "scheduled",
    },
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: "ObjectId", ref: "User", default: null },
    cancellationReason: { type: String, default: null, trim: true, maxlength: 500 },
    rescheduledToId: { type: "ObjectId", ref: "ClassOccurrence", default: null },
    rescheduledFromId: { type: "ObjectId", ref: "ClassOccurrence", default: null },
    attendanceSessionId: { type: "ObjectId", ref: "AttendanceSession", default: null },
    ...actorFields,
  },
  { ...baseSchemaOptions, collection: COLLECTIONS.classOccurrences },
);

/**
 * One occurrence per offering per date per period.
 *
 * The period is part of the key precisely so that a subject taught twice on one day — the
 * legitimate case the brief calls out — is representable, while a genuine duplicate (the
 * same period generated twice by two overlapping runs of the generator) is impossible.
 *
 * This index is also the idempotency guarantee for occurrence generation: a second run
 * inserts nothing rather than creating doubles, so the generator can be re-run safely after
 * a restart.
 */
classOccurrenceSchema.index(
  { courseOfferingId: 1, scheduledDate: 1, period: 1 },
  { unique: true, name: "uniq_offering_date_period" },
);

/** The monitoring service's hot path: faculty + date, and date + state. */
classOccurrenceSchema.index({ facultyUserId: 1, scheduledDate: 1 }, { name: "faculty_date" });
classOccurrenceSchema.index({ scheduledDate: 1, state: 1 }, { name: "date_state" });
classOccurrenceSchema.index({ termId: 1, scheduledDate: 1 }, { name: "term_date" });
classOccurrenceSchema.index({ timetableEntryId: 1, scheduledDate: 1 }, { name: "entry_date" });
classOccurrenceSchema.index({ sectionId: 1, scheduledDate: 1 }, { name: "section_date" });
classOccurrenceSchema.index({ attendanceSessionId: 1 }, { name: "session" });

export type ClassOccurrenceDocument = HydratedDocument<ClassOccurrenceFields>;
export const ClassOccurrenceModel = model<ClassOccurrenceFields>(
  "ClassOccurrence",
  classOccurrenceSchema,
);