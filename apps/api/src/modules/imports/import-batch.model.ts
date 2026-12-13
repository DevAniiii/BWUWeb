import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import { IMPORT_KINDS, type ImportKind, type ImportRowError } from "@ams/contracts";

import { COLLECTIONS, baseSchemaOptions, type TimestampFields } from "../../infra/db/schema-conventions.js";

/**
 * A staged CSV import.
 *
 * ## Why an import is a durable record rather than a request
 *
 * The workflow is deliberately two-phase: `preview` parses and validates a file without
 * writing anything, then `commit` applies the rows that passed. A registrar uploading
 * 800 students must see the 12 broken rows *before* anything exists in the database — a
 * single-phase import that half-succeeds is the worst outcome, because the operator
 * cannot tell what to re-run.
 *
 * The preview therefore has to survive between the two requests, which makes it a
 * document: the parsed rows are staged here, and `commit` re-validates them against
 * current data rather than trusting the browser to send them back. Between preview and
 * commit another administrator may have created the same enrolment number.
 *
 * ## Bounded arrays
 *
 * `errors` is capped and `errorCount` carries the true total, because a 20 000-row
 * broken file would otherwise produce a 20 000-element array inside one document,
 * which risks the 16 MB document limit and is useless to a human anyway — nobody fixes
 * four thousand rows from a screen.
 */

/**
 * A stored row-level validation failure.
 *
 * `code` is the contract's union rather than a bare string, so a new code cannot be
 * introduced here without also being added to the API contract the client validates
 * against.
 */
export interface ImportRowErrorFields {
  row: number;
  column: string | null;
  code: ImportRowError["code"];
  message: string;
  value: string | null;
}

/** The maximum number of per-row errors retained. The true total is in `errorCount`. */
export const MAX_RETAINED_ERRORS = 500;
/** The maximum number of sample rows retained for the preview screen. */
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
  /** The true error total; `errors` is a bounded sample of it. */
  errorCount: number;

  detectedColumns: string[];
  missingColumns: string[];
  unknownColumns: string[];
  /**
   * Per-row validation failures.
   *
   * Named `rowErrors` rather than `errors` because `errors` is a reserved Mongoose
   * document path — assigning to it collides with the document's own validation error
   * bag. The API contract still uses `errors`; the rename is internal and mapped in the
   * serialiser.
   */
  rowErrors: ImportRowErrorFields[];
  sampleRows: Array<{ row: number; values: Record<string, string | null> }>;

  /**
   * Normalised, validated rows ready to be written.
   *
   * Bounded by `MAX_IMPORT_ROWS` from the contract. This holds only staged *input* —
   * never committed academic data — which is what makes the TTL index below safe: an
   * abandoned preview is deleted by MongoDB with no academic consequence.
   */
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

/** The administrator list: newest first, optionally filtered by kind and status. */
importBatchSchema.index({ kind: 1, createdAt: -1 }, { name: "kind_created" });
/** "What is still staged?" for the operator's review queue. */
importBatchSchema.index({ status: 1, expiresAt: 1 }, { name: "status_expiry" });
/** "Imports I started". */
importBatchSchema.index({ createdByUserId: 1, createdAt: -1 }, { name: "creator_created" });
/**
 * TTL: an abandoned preview is removed automatically.
 *
 * This is safe precisely because a batch holds only staged input until `commit` runs;
 * nothing here is a system of record. A committed import's *effects* live in the
 * academic collections and are unaffected by this deletion.
 */
importBatchSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "ttl_expiry" });

export type ImportBatchDocument = HydratedDocument<ImportBatchFields>;

export const ImportBatchModel = model<ImportBatchFields>(
  "ImportBatch",
  importBatchSchema,
  COLLECTIONS.importBatches,
);
