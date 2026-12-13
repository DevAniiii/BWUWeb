import { Schema, model, type HydratedDocument, type Types } from "mongoose";

import { AUDIT_ACTIONS } from "@ams/contracts";

import { COLLECTIONS, baseSchemaOptions } from "../../infra/db/schema-conventions.js";


const changeSchema = new Schema<{ field: string; before: unknown; after: unknown }>(
  {
    field: { type: String, required: true, maxlength: 120 },
    before: { type: Schema.Types.Mixed, default: null },
    after: { type: Schema.Types.Mixed, default: null },
  },
  { _id: false, versionKey: false },
);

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
  { ...baseSchemaOptions, timestamps: false },
);

auditLogSchema.index({ at: -1 }, { name: "at_desc" });
auditLogSchema.index({ resourceType: 1, resourceId: 1, at: -1 }, { name: "resource_at" });
auditLogSchema.index({ actorUserId: 1, at: -1 }, { name: "actor_at" });
auditLogSchema.index({ action: 1, at: -1 }, { name: "action_at" });
auditLogSchema.index({ requestId: 1 }, { name: "request_id", sparse: true });

export type AuditLogDocument = HydratedDocument<AuditLogFields>;

export const AuditLogModel = model<AuditLogFields>("AuditLog", auditLogSchema, COLLECTIONS.auditLogs);
