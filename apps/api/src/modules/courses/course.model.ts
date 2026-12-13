import { Schema, model } from "mongoose";

import { COLLECTIONS, actorFields, archiveFields, baseSchemaOptions, type ActorFields, type ArchiveFields, type TimestampFields, type Types} from "../../infra/db/schema-conventions.js";


export type CourseType = "theory" | "practical" | "project" | "tutorial";

export interface CourseFields extends ArchiveFields, ActorFields, TimestampFields {
  code: string;
  title: string;
  description: string | null;
  departmentId: Types.ObjectId;
  credits: number;
  courseType: CourseType;
  contactHoursPerWeek: number | null;
}

const courseSchemaDefinition = new Schema<CourseFields>(
  {
    code: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      minlength: 2,
      maxlength: 24,
    },
    title: { type: String, required: true, trim: true, minlength: 2, maxlength: 200 },
    description: { type: String, default: null, trim: true, maxlength: 2000 },
    departmentId: { type: "ObjectId", ref: "Department", required: true },
    credits: { type: Number, required: true, min: 0, max: 30 },
    courseType: {
      type: String,
      required: true,
      enum: ["theory", "practical", "project", "tutorial"],
      default: "theory",
    },
    contactHoursPerWeek: { type: Number, default: null, min: 0, max: 40 },
    ...archiveFields,
    ...actorFields,
  },
  baseSchemaOptions,
);

courseSchemaDefinition.index({ code: 1 }, { unique: true, name: "uniq_code" });
courseSchemaDefinition.index({ departmentId: 1, status: 1 }, { name: "department_status" });
courseSchemaDefinition.index(
  { title: "text", code: "text" },
  { name: "course_text", weights: { code: 10, title: 5 } },
);

export const CourseModel = model<CourseFields>("Course", courseSchemaDefinition, COLLECTIONS.courses);
