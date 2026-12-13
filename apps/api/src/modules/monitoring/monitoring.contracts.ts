import { MONITORING_STATUSES } from "@ams/domain";
import { z } from "zod";

/**
 * The monitoring status enum, derived from the domain module rather than restated.
 *
 * A second copy of this list would be a place for the two to disagree, and a status the API
 * can emit but the validator rejects is exactly the kind of bug that only shows up in
 * production. `z.enum` needs a non-empty tuple, so the domain constant is asserted to one.
 */
export const monitoringStatusSchema = z.enum(
  MONITORING_STATUSES as unknown as [string, ...string[]],
);
export type MonitoringStatusInput = z.infer<typeof monitoringStatusSchema>;
