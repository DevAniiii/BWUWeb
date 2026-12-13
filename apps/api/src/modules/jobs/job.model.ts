import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import { JOB_STATUSES, JOB_TYPES } from "@ams/contracts";

import { COLLECTIONS, baseSchemaOptions, type TimestampFields } from "../../infra/db/schema-conventions.js";


export interface JobFields extends TimestampFields {
  type: (typeof JOB_TYPES)[number];
  status: (typeof JOB_STATUSES)[number];
  priority: number;
  progress: number;
  attempts: number;
  maxAttempts: number;
  runAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  lastError: string | null;
  failureCode: string | null;

  createdByUserId: Types.ObjectId | null;
  requestId: string | null;

  payload: Record<string, unknown>;
  payloadSummary: Record<string, unknown>;
  resultSummary: Record<string, unknown> | null;

  leaseOwner: string | null;
  leaseExpiresAt: Date | null;

  dedupeKey: string | null;
}

const jobSchema = new Schema<JobFields>(
  {
    type: { type: String, required: true, enum: JOB_TYPES as unknown as string[] },
    status: {
      type: String,
      required: true,
      enum: JOB_STATUSES as unknown as string[],
      default: "queued",
    },
    priority: { type: Number, required: true, default: 0, min: 0, max: 100 },
    progress: { type: Number, required: true, default: 0, min: 0, max: 100 },
    attempts: { type: Number, required: true, default: 0, min: 0 },
    maxAttempts: { type: Number, required: true, default: 5, min: 1, max: 20 },
    runAt: { type: Date, required: true, default: () => new Date() },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    lastError: { type: String, default: null, maxlength: 4000 },
    failureCode: { type: String, default: null, maxlength: 64 },

    createdByUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    requestId: { type: String, default: null, maxlength: 128 },

    payload: { type: Schema.Types.Mixed, required: true, default: () => ({}) },
    payloadSummary: { type: Schema.Types.Mixed, required: true, default: () => ({}) },
    resultSummary: { type: Schema.Types.Mixed, default: null },

    leaseOwner: { type: String, default: null, maxlength: 128 },
    leaseExpiresAt: { type: Date, default: null },

    dedupeKey: { type: String, default: null, maxlength: 200 },
  },
  baseSchemaOptions,
);

jobSchema.index({ status: 1, runAt: 1, priority: -1 }, { name: "claim" });
jobSchema.index({ type: 1, status: 1 }, { name: "type_status" });
jobSchema.index({ createdByUserId: 1, createdAt: -1 }, { name: "creator_created" });
jobSchema.index({ leaseExpiresAt: 1 }, { name: "lease_expiry", sparse: true });
jobSchema.index(
  { dedupeKey: 1 },
  {
    unique: true,
    name: "uniq_dedupe",
    partialFilterExpression: { dedupeKey: { $type: "string" }, status: { $in: ["queued", "running"] } },
  },
);

export type JobDocument = HydratedDocument<JobFields>;

export const JobModel = model<JobFields>("Job", jobSchema, COLLECTIONS.jobs);

export const DEFAULT_JOB_MAX_ATTEMPTS = 5;
