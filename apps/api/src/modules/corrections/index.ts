/**
 * Corrections module.
 *
 * Exposes the router factory, the service factory and the model for index scripts.
 */

export { createCorrectionsRouter } from "./corrections.routes.js";

export { createCorrectionsService } from "./corrections.service.js";
export type { CorrectionsService } from "./corrections.service.js";

export { CorrectionRequestModel } from "./correction-request.model.js";
export type {
  CorrectionRequestFields,
  CorrectionCurrentValueFields,
  CorrectionProposedValueFields,
} from "./correction-request.model.js";
