/**
 * Audit module.
 *
 * The router is read-only by design — see the note in `audit.routes.ts`. The service
 * is exported because every mutating module writes audit entries, and the model for
 * index migrations and integration tests.
 */

export { createAuditRouter } from "./audit.routes.js";
export {
  createAuditService,
  sanitiseChanges,
  diffFields,
  auditLabel,
  type AuditService,
  type AuditEntryInput,
  type AuditChange,
} from "./audit.service.js";
export { AuditLogModel, type AuditLogFields, type AuditLogDocument } from "./audit.model.js";
