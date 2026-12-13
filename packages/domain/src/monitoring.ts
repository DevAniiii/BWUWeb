
export const MONITORING_STATUSES = [
  "upcoming",
  "in_progress",
  "awaiting_submission",
  "draft",
  "pending",
  "submitted",
  "cancelled",
  "rescheduled",
] as const;

export type MonitoringStatus = (typeof MONITORING_STATUSES)[number];

export type SessionState = "none" | "draft" | "submitted";

export interface MonitoringInput {
  readonly occurrenceState: "scheduled" | "cancelled" | "rescheduled";
  readonly date: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly sessionState: SessionState;
  readonly graceMinutes: number;
  readonly now: Date;
  readonly utcOffsetMinutes: number;
}

export function minutesOfDay(time: string): number {
  const [hours, minutes] = time.split(":");
  return Number(hours) * 60 + Number(minutes);
}

export function instantOf(date: string, time: string, utcOffsetMinutes: number): Date {
  const [year, month, day] = date.split("-").map(Number);
  const minutes = minutesOfDay(time);
  return new Date(
    Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1, 0, 0, 0, 0) +
      (minutes - utcOffsetMinutes) * 60_000,
  );
}

export function deriveMonitoringStatus(input: MonitoringInput): MonitoringStatus {
  if (input.occurrenceState === "cancelled") return "cancelled";
  if (input.occurrenceState === "rescheduled") return "rescheduled";
  if (input.sessionState === "submitted") return "submitted";
  if (input.sessionState === "draft") return "draft";

  const start = instantOf(input.date, input.startTime, input.utcOffsetMinutes);
  const end = instantOf(input.date, input.endTime, input.utcOffsetMinutes);
  const graceEnd = new Date(end.getTime() + input.graceMinutes * 60_000);

  if (input.now < start) return "upcoming";
  if (input.now < end) return "in_progress";
  if (input.now < graceEnd) return "awaiting_submission";
  return "pending";
}

export function isOutstanding(status: MonitoringStatus): boolean {
  return status === "draft" || status === "pending" || status === "awaiting_submission";
}

export function isUpcoming(status: MonitoringStatus): boolean {
  return status === "upcoming";
}

export type ReminderStage = "first" | "second" | "daily";

export interface ReminderPolicy {
  readonly firstReminderMinutes: number;
  readonly secondReminderMinutes: number;
  readonly dailySummaryTime: string;
}

export const DEFAULT_REMINDER_POLICY: ReminderPolicy = {
  firstReminderMinutes: 15,
  secondReminderMinutes: 120,
  dailySummaryTime: "18:00",
};

export const DEFAULT_GRACE_MINUTES = DEFAULT_REMINDER_POLICY.firstReminderMinutes;

export function dueReminderStage(
  input: MonitoringInput,
  policy: ReminderPolicy,
): Exclude<ReminderStage, "daily"> | null {
  const status = deriveMonitoringStatus(input);
  if (status !== "pending" && status !== "draft") return null;

  const end = instantOf(input.date, input.endTime, input.utcOffsetMinutes);
  const elapsedMinutes = (input.now.getTime() - end.getTime()) / 60_000;

  if (elapsedMinutes >= policy.secondReminderMinutes) return "second";
  if (elapsedMinutes >= policy.firstReminderMinutes) return "first";
  return null;
}

export function isDailySummaryDue(
  input: {
    readonly now: Date;
    readonly utcOffsetMinutes: number;
    readonly lastSummaryDate: string | null;
    readonly outstandingCount: number;
  },
  policy: ReminderPolicy,
): { due: boolean; localDate: string } {
  const localNow = new Date(input.now.getTime() + input.utcOffsetMinutes * 60_000);
  const localDate = localNow.toISOString().slice(0, 10);
  const minutesNow = localNow.getUTCHours() * 60 + localNow.getUTCMinutes();
  const dueTime = minutesOfDay(policy.dailySummaryTime);

  const alreadySentToday = input.lastSummaryDate === localDate;
  const due = !alreadySentToday && minutesNow >= dueTime && input.outstandingCount > 0;
  return { due, localDate };
}

export const MONITORING_STATUS_LABELS: Record<MonitoringStatus, string> = {
  upcoming: "Upcoming",
  in_progress: "In progress",
  awaiting_submission: "Awaiting submission",
  draft: "Draft",
  pending: "Pending",
  submitted: "Submitted",
  cancelled: "Cancelled",
  rescheduled: "Rescheduled",
};

export const STUDENT_CLASS_STATUS_LABELS: Record<MonitoringStatus, string> = {
  upcoming: "Not yet held",
  in_progress: "In progress",
  awaiting_submission: "Awaiting faculty submission",
  draft: "Awaiting faculty submission",
  pending: "Awaiting faculty submission",
  submitted: "Recorded",
  cancelled: "Cancelled",
  rescheduled: "Rescheduled",
};