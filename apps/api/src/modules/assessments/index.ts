/**
 * Internal assessment module (CT-1, CT-2 and assignments).
 *
 * The public surface is intentionally small: the router factory for `container.ts`,
 * the service factory (and its interface) for the dashboard/report/notification
 * modules, and the three models so index migration scripts and integration tests can
 * address the collections directly.
 */

export { createAssessmentsRouter } from "./assessments.routes.js";

export { createAssessmentsService } from "./assessments.service.js";
export type {
  AssessmentsService,
  InternalTotalRow,
  Paginated,
  PublishedAssessmentSummary,
  ResolvedScheme,
} from "./assessments.service.js";

export {
  AssessmentDefinitionModel,
  newResultsVersion,
} from "./assessment-definition.model.js";
export type { AssessmentDefinitionDocument } from "./assessment-definition.model.js";

export { AssessmentResultModel } from "./assessment-result.model.js";
export type { AssessmentResultDocument } from "./assessment-result.model.js";

export { AssessmentRevisionModel } from "./assessment-revision.model.js";
export type { AssessmentRevisionDocument } from "./assessment-revision.model.js";

export * from "./assessments.serialiser.js";
