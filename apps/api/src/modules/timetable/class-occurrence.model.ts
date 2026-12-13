import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import {
  COLLECTIONS,
  actorFields,
  baseSchemaOptions,
  type ActorFields,
  type TimestampFields,
} from "../../infra/db/schema-conventions.js";

export interface ClassOccurrenceFields extends ActorFields, TimestampFields {
  timetableEntryId: Types.ObjectId | null;
  courseOfferingId: Types.ObjectId;
  courseId: Types.ObjectId;
  sectionId: Types.ObjectId;
  programmeId: Types.ObjectId;
  termId: Types.ObjectId;
  facultyUserId: Types.ObjectId;
  scheduledDate: Date;
  scheduledStartTime: string;
  scheduledEndTime: string;
  period: string;
  room: string | null;
  state: "scheduled" | "cancelled" | "rescheduled";
  cancelledAt: Date | null;
  cancelledBy: Types.ObjectId | null;
  cancellationReason: string | null;
  rescheduledToId: Types.ObjectId | null;
  rescheduledFromId: Types.ObjectId | null;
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

classOccurrenceSchema.index(
  { courseOfferingId: 1, scheduledDate: 1, period: 1 },
  { unique: true, name: "uniq_offering_date_period" },
);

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