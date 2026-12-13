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

/**
 * The correction workflow.
 *
 * Attendance marks and published results become read-only after a defined window.
 * Beyond it the original recorder cannot simply edit history: they raise a request,
 * an administrator reviews it, and only an approval writes the change — with both
 * the request and the applied change audited.
 *
 * Two fields carry the design:
 *
 *  - `proposedValue` is a small typed payload, not free text, so an approval can be
 *    applied mechanically and a reviewer can see exactly what would change.
 *  - `currentValue` is a **snapshot taken at request time**. A reviewer must see the
 *    value the request was raised against even if the underlying record has since
 *    been corrected by an administrator — otherwise the diff they are approving is
 *    against a moving target.
 *
 * The unique partial index on `{ resourceType, resourceId }` where `status` is
 * `pending` is the important one: without it two faculty members could raise
 * conflicting requests against the same mark, both could be approved, and the
 * record's final value would depend on which approval landed last. Making the
 * second *pending* request impossible is what keeps the workflow linear.
 */

/** Mirrors `correctionProposedValueSchema`. */
export interface CorrectionProposedValueFields {
  status: string;
  marks: number | null;
}

/**
 * Snapshot of the record at request time, including the academic context a reviewer
 * needs to judge the request without opening four other screens. Storing the
 * assessment title and session date means a later rename of either cannot change
 * what an already-reviewed request appears to have been about.
 */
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
  /** When the request was raised; the sort key for the reviewer inbox. */
  requestedAt: Date;
  reviewedByUserId: Types.ObjectId | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  /** Populated when an approval was applied to the underlying record. */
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
    /** Denormalised so scope checks and cache invalidation need no join. */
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

// The reviewer inbox: pending first, newest first — an equality on `status`
// followed by the sort key.
correctionRequestSchema.index({ status: 1, requestedAt: -1 }, { name: "status_requested" });
// "The history of this record", used by the audit-style resource view.
correctionRequestSchema.index({ resourceType: 1, resourceId: 1 }, { name: "resource" });
// The requester's own list, newest first.
correctionRequestSchema.index({ requestedByUserId: 1, requestedAt: -1 }, { name: "requester_requested" });
// At most one *pending* request per record. See the module comment.
correctionRequestSchema.index(
  { resourceType: 1, resourceId: 1 },
  { unique: true, partialFilterExpression: { status: "pending" }, name: "uniq_pending_resource" },
);

export const CorrectionRequestModel = model<CorrectionRequestFields>(
  "CorrectionRequest",
  correctionRequestSchema,
  COLLECTIONS.correctionRequests,
);
