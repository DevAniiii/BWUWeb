import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import { AUDIT_ACTIONS } from "@ams/contracts";

import { COLLECTIONS, baseSchemaOptions } from "../../infra/db/schema-conventions.js";

/**
 * The audit log.
 *
 * Append-oriented by construction. There is no update or delete path in the
 * application, and the API exposes read-only search. Nothing here is trusted to be
 * immutable against a database administrator — that is what MongoDB's own
 * role-based access control and, in a regulated deployment, a write-once backup
 * are for — but the application itself cannot rewrite history.
 *
 * `changes` stores a field-level diff rather than a snapshot of the record. A
 * snapshot would duplicate academic data (including personal data) into a second
 * collection with a different retention policy, which is both a privacy liability
 * and a consistency problem: the log would disagree with the record once a later
 * change was made.
 */

const changeSchema = new Schema<{ field: string; before: unknown; after: unknown }>(
  {
    field: { type: String, required: true, maxlength: 120 },
    before: { type: Schema.Types.Mixed, default: null },
    after: { type: Schema.Types.Mixed, default: null },
  },
  { _id: false, versionKey: false },
);

/**
 * The audit document as persisted.
 *
 * Declared explicitly because `Schema` cannot infer a document type from a definition
 * that spreads shared fragments — the fallback is `{}`, which would make every field
 * access on a loaded entry unchecked. See `infra/db/schema-conventions.ts`.
 */
export interface AuditLogFields {
  action: string;
  actorUserId: Types.ObjectId | null;
  actorRole: string | null;
  actorName: string | null;
  resourceType: string;
  resourceId: Types.ObjectId | null;
  resourceLabel: string | null;
  changes: Array<{ field: string; before: unknown; after: unknown }>;
  reason: string | null;
  requestId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  at: Date;
}

const auditLogSchema = new Schema<AuditLogFields>(
  {
    action: { type: String, required: true, enum: AUDIT_ACTIONS as unknown as string[] },
    actorUserId: { type: "ObjectId", ref: "User", default: null },
    /**
     * The actor's role and name are denormalised so a historical entry remains
     * readable after an account is renamed or removed. An audit trail that depends
     * on a live join can be silently rewritten by editing the referenced row.
     */
    actorRole: { type: String, default: null, maxlength: 40 },
    actorName: { type: String, default: null, maxlength: 160 },

    resourceType: { type: String, required: true, maxlength: 64 },
    resourceId: { type: "ObjectId", default: null },
    resourceLabel: { type: String, default: null, maxlength: 240 },

    changes: { type: [changeSchema], required: true, default: [] },
    reason: { type: String, default: null, maxlength: 1000 },

    requestId: { type: String, default: null, maxlength: 128 },
    ipAddress: { type: String, default: null, maxlength: 64 },
    userAgent: { type: String, default: null, maxlength: 512 },

    at: { type: Date, required: true, default: () => new Date() },
  },
  // `timestamps: false` in base options would be wrong here: `at` is the single
  // authoritative instant, and a separate `createdAt` would only invite confusion
  // about which one to order by.
  { ...baseSchemaOptions, timestamps: false },
);

/**
 * Indexes serve the three ways the log is actually read: the global feed ordered
 * by time (administrator overview), one resource's history (the "what happened to
 * this mark?" question), and one actor's activity.
 */
auditLogSchema.index({ at: -1 }, { name: "at_desc" });
auditLogSchema.index({ resourceType: 1, resourceId: 1, at: -1 }, { name: "resource_at" });
auditLogSchema.index({ actorUserId: 1, at: -1 }, { name: "actor_at" });
auditLogSchema.index({ action: 1, at: -1 }, { name: "action_at" });
auditLogSchema.index({ requestId: 1 }, { name: "request_id", sparse: true });

export type AuditLogDocument = HydratedDocument<AuditLogFields>;

export const AuditLogModel = model<AuditLogFields>("AuditLog", auditLogSchema, COLLECTIONS.auditLogs);
