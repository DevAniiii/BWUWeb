/**
 * Background jobs.
 *
 * Job state is authoritative in MongoDB; the transport is only a wake-up signal. See
 * `docs/adr/0007-background-job-execution.md` and the header of `job.model.ts`.
 */

export { createJobsRouter } from "./jobs.routes.js";
export {
  createJobsService,
  backoffDelayMs,
  isTerminalFailure,
  type JobsService,
  type EnqueueJobInput,
} from "./jobs.service.js";
export { JobModel, DEFAULT_JOB_MAX_ATTEMPTS, type JobFields, type JobDocument } from "./job.model.js";
export {
  createJobRunner,
  type JobRunner,
  type JobHandler,
  type JobHandlerRegistry,
  type JobHandlerContext,
} from "./queue.js";
export { createJobHandlers, type JobHandlerDependencies } from "./handlers.js";
