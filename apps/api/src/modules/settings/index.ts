/**
 * Institutional settings and academic policy.
 *
 * Exports the router, the service (which every academic module consults to resolve a
 * policy), and the three models for index migrations and integration tests.
 */

export { createSettingsRouter } from "./settings.routes.js";
export {
  createSettingsService,
  serialiseSettings,
  type SettingsService,
  type SettingsServiceDeps,
  type PolicyResolutionRequest,
  type EffectivePolicyWithSource,
} from "./settings.service.js";
export {
  InstitutionalSettingsModel,
  AttendancePolicyModel,
  AssessmentSchemeModel,
  buildDefaultInstitutionalSettings,
  type InstitutionalSettingsFields,
  type AttendancePolicyRowFields,
  type AssessmentSchemeRowFields,
  type InstitutionProfileFields,
  type SessionSecurityFields,
  type RetentionFields,
  type SettingsPermissionFields,
  type AssessmentComponentFields,
  type AssessmentSchemeFields,
} from "./settings.model.js";
