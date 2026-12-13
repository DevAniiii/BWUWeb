/**
 * Reporting.
 *
 * Owns no aggregation: every figure comes from the attendance-summary or assessment
 * service, which are the only implementations of academic arithmetic. What this module
 * adds is scope enforcement, cross-domain composition and CSV formatting.
 */

export { createReportsRouter } from "./reports.routes.js";
export { createReportsService, type ReportsService, type ReportsServiceDeps } from "./reports.service.js";
