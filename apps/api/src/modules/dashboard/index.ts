/**
 * Purpose-built dashboard summaries.
 *
 * One authorised read per portal rather than a dozen resource calls composed in the
 * browser, so the screen renders in a single stage and the definition of "below the
 * requirement" lives on the server where the domain functions are.
 */

export { createDashboardRouter } from "./dashboard.routes.js";
export {
  createDashboardService,
  type DashboardService,
  type DashboardServiceDeps,
} from "./dashboard.service.js";
