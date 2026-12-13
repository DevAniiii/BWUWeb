import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import { IMPORT_KINDS, type ImportKind, type ImportRowError } from "@ams/contracts";

import { COLLECTIONS, baseSchemaOptions, type TimestampFields } from "../../infra/db/schema-conventions.js";


export interface ImportRowErrorFields {
  row: number;
  column: string | null;
  code: ImportRowError["code"];
  message: string;
  value: string | null;
}

export const MAX_RETAINED_ERRORS = 500;
export const MAX_SAMPLE_ROWS = 20;

export interface ImportBatchFields extends TimestampFields {
  kind: ImportKind;
  fileName: string;
  fileSizeBytes: number;
  status: "previewed" | "committing" | "completed" | "failed" | "expired";

  totalRows: number;
  validRows: number;
  errorRows: number;
  duplicateRows: number;
  errorCount: number;

  detectedColumns: string[];
  missingColumns: string[];
  unknownColumns: string[];
  rowErrors: ImportRowErrorFields[];
  sampleRows: Array<{ row: number; values: Record<string, string | null> }>;

  stagedRows: Array<Record<string, string | null>>;

  result: Record<string, unknown> | null;
  jobId: Types.ObjectId | null;
  failureReason: string | null;
  createdByUserId: Types.ObjectId | null;
  expiresAt: Date;
}

const importRowErrorSchema = new Schema<ImportRowErrorFields>(
  {
    row: { type: Number, required: true, min: 1 },
    column: { type: String, default: null, maxlength: 64 },
    code: { type: String, required: true, maxlength: 40 },
    message: { type: String, required: true, maxlength: 500 },
    value: { type: String, default: null, maxlength: 200 },
  },
  { _id: false, versionKey: false },
);

const importBatchSchema = new Schema<ImportBatchFields>(
  {
    kind: { type: String, required: true, enum: IMPORT_KINDS as unknown as string[] },
    fileName: { type: String, required: true, maxlength: 260 },
    fileSizeBytes: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      required: true,
      enum: ["previewed", "committing", "completed", "failed", "expired"],
      default: "previewed",
    },

    totalRows: { type: Number, required: true, default: 0, min: 0 },
    validRows: { type: Number, required: true, default: 0, min: 0 },
    errorRows: { type: Number, required: true, default: 0, min: 0 },
    duplicateRows: { type: Number, required: true, default: 0, min: 0 },
    errorCount: { type: Number, required: true, default: 0, min: 0 },

    detectedColumns: { type: [String], required: true, default: [] },
    missingColumns: { type: [String], required: true, default: [] },
    unknownColumns: { type: [String], required: true, default: [] },
    rowErrors: { type: [importRowErrorSchema], required: true, default: [] },
    sampleRows: { type: Schema.Types.Mixed, required: true, default: [] },
    stagedRows: { type: Schema.Types.Mixed, required: true, default: [] },

    result: { type: Schema.Types.Mixed, default: null },
    jobId: { type: Schema.Types.ObjectId, ref: "Job", default: null },
    failureReason: { type: String, default: null, maxlength: 1000 },
    createdByUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    expiresAt: { type: Date, required: true },
  },
  baseSchemaOptions,
);

importBatchSchema.index({ kind: 1, createdAt: -1 }, { name: "kind_created" });
importBatchSchema.index({ status: 1, expiresAt: 1 }, { name: "status_expiry" });
importBatchSchema.index({ createdByUserId: 1, createdAt: -1 }, { name: "creator_created" });
importBatchSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "ttl_expiry" });

export type ImportBatchDocument = HydratedDocument<ImportBatchFields>;

export const ImportBatchModel = model<ImportBatchFields>(
  "ImportBatch",
  importBatchSchema,
  COLLECTIONS.importBatches,
);
