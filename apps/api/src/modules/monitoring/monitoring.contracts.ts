import { MONITORING_STATUSES } from "@ams/domain";
import { z } from "zod";

export const monitoringStatusSchema = z.enum(
  MONITORING_STATUSES as unknown as [string, ...string[]],
);
export type MonitoringStatusInput = z.infer<typeof monitoringStatusSchema>;
