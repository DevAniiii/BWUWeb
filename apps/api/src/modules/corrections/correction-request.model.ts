import { Schema, model } from "mongoose";

import {
  CORRECTION_RESOURCE_TYPES,
  CORRECTION_STATUSES,
} from "@ams/contracts";

import {
  COLLECTIONS,
  baseSchemaOptions,
  type TimestampFields,
  type Types,
} from "../../infra/db/schema-conventions.js";


export interface CorrectionProposedValueFields {
  status: string;
  marks: number | null;
}

export interface CorrectionCurrentValueFields {
  status: string | null;
  marks: number | null;
  maxMarks: number | null;
  sessionDate: Date | null;
  assessmentTitle: string | null;
}

export interface CorrectionRequestFields extends TimestampFields {
  resourceType: "attendance_record" | "assessment_result";
  resourceId: Types.ObjectId;
  courseOfferingId: Types.ObjectId;
  studentUserId: Types.ObjectId;
  requestedByUserId: Types.ObjectId;
  proposedValue: CorrectionProposedValueFields;
  currentValue: CorrectionCurrentValueFields;
  reason: string;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  requestedAt: Date;
  reviewedByUserId: Types.ObjectId | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  appliedAt: Date | null;
}

const proposedValueSchema = new Schema<CorrectionProposedValueFields>(
  {
    status: { type: String, required: true, maxlength: 40 },
    marks: { type: Number, default: null, min: 0, max: 1000 },
  },
  { _id: false, versionKey: false, strict: "throw" },
);

const currentValueSchema = new Schema<CorrectionCurrentValueFields>(
  {
    status: { type: String, default: null, maxlength: 40 },
    marks: { type: Number, default: null, min: 0, max: 1000 },
    maxMarks: { type: Number, default: null, min: 0, max: 1000 },
    sessionDate: { type: Date, default: null },
    assessmentTitle: { type: String, default: null, maxlength: 140 },
  },
  { _id: false, versionKey: false, strict: "throw" },
);

const correctionRequestSchema = new Schema<CorrectionRequestFields>(
  {
    resourceType: {
      type: String,
      required: true,
      enum: CORRECTION_RESOURCE_TYPES as unknown as string[],
    },
    resourceId: { type: "ObjectId", required: true },
    courseOfferingId: { type: "ObjectId", ref: "CourseOffering", required: true },
    studentUserId: { type: "ObjectId", ref: "User", required: true },
    requestedByUserId: { type: "ObjectId", ref: "User", required: true },

    proposedValue: { type: proposedValueSchema, required: true },
    currentValue: { type: currentValueSchema, required: true },
    reason: { type: String, required: true, trim: true, minlength: 3, maxlength: 500 },

    status: {
      type: String,
      required: true,
      enum: CORRECTION_STATUSES as unknown as string[],
      default: "pending",
    },
    requestedAt: { type: Date, required: true, default: () => new Date() },
    reviewedByUserId: { type: "ObjectId", ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
    reviewNote: { type: String, default: null, maxlength: 1000 },
    appliedAt: { type: Date, default: null },
  },
  baseSchemaOptions,
);

correctionRequestSchema.index({ status: 1, requestedAt: -1 }, { name: "status_requested" });
correctionRequestSchema.index({ resourceType: 1, resourceId: 1 }, { name: "resource" });
correctionRequestSchema.index({ requestedByUserId: 1, requestedAt: -1 }, { name: "requester_requested" });
correctionRequestSchema.index(
  { resourceType: 1, resourceId: 1 },
  { unique: true, partialFilterExpression: { status: "pending" }, name: "uniq_pending_resource" },
);

export const CorrectionRequestModel = model<CorrectionRequestFields>(
  "CorrectionRequest",
  correctionRequestSchema,
  COLLECTIONS.correctionRequests,
);
