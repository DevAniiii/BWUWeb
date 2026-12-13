/**
 * Attendance monitoring: when is a class overdue, and what reminder does it warrant?
 *
 * ## Why this lives in the pure domain package
 *
 * The rules below decide whether a faculty member is chased about an unrecorded class.
 * Getting them wrong is not a cosmetic bug: a false positive nags somebody who did nothing
 * wrong, and a false negative hides a gap in the academic record until it is too late to
 * reconstruct. That means the rules need to be tested exhaustively and in isolation, with no
 * database and no clock — which is exactly what a pure module allows.
 *
 * The API passes in "now"; nothing here calls `Date.now()`. A test can therefore check what
 * happens at the exact boundary of the grace period, and the same function produces the same
 * answer in a test as in production.
 *
 * ## The eight statuses, and how each is derived
 *
 * | Status | Derived when |
 * |---|---|
 * | `cancelled` | the occurrence was cancelled — a stored fact |
 * | `rescheduled` | the occurrence was moved — a stored fact |
 * | `submitted` | attendance is `submitted` |
 * | `draft` | a session exists but is still `draft` |
 * | `upcoming` | now is before the scheduled start |
 * | `in_progress` | now is between start and end |
 * | `awaiting_submission` | ended, still inside the grace period, nothing submitted |
 * | `pending` | ended, grace expired, nothing submitted |
 *
 * `draft` outranks the clock on purpose: once somebody has started entering a register, the
 * useful message is "finish it", not "you have not started". A draft that is also past its
 * grace period is still `draft` — it is actionable and the reminder stage machinery handles
 * the escalation.
 */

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

/**
 * How a session's submission state reads to the monitoring service.
 *
 * `none` means no attendance session exists at all. `draft` means one exists but has not
 * been submitted — the brief is explicit that this must **not** count as complete.
 */
export type SessionState = "none" | "draft" | "submitted";

export interface MonitoringInput {
  /** The occurrence's stored state. */
  readonly occurrenceState: "scheduled" | "cancelled" | "rescheduled";
  /** The date of the class, as "YYYY-MM-DD" in the institution timezone. */
  readonly date: string;
  /** Scheduled start, "HH:mm". */
  readonly startTime: string;
  /** Scheduled end, "HH:mm". */
  readonly endTime: string;
  /** The attendance session for this occurrence, if one exists. */
  readonly sessionState: SessionState;
  /**
   * Minutes after the scheduled end before the class counts as overdue.
   *
   * Within this window the class is `awaiting_submission` — the faculty member may simply
   * still be walking back from the classroom, and a reminder then would be noise.
   */
  readonly graceMinutes: number;
  /** The current instant, supplied by the caller. */
  readonly now: Date;
  /** The institution's UTC offset in minutes, e.g. +330 for IST. */
  readonly utcOffsetMinutes: number;
}

/** Minutes since midnight for an "HH:mm" string. */
export function minutesOfDay(time: string): number {
  const [hours, minutes] = time.split(":");
  return Number(hours) * 60 + Number(minutes);
}

/**
 * The instant a local wall-clock time occurs on a given date.
 *
 * The institution runs on one timezone, so a fixed offset is used rather than a full tz
 * database: India has no daylight saving, and the offset is configuration. Doing this
 * arithmetically keeps the module pure and makes the boundary tests deterministic.
 */
export function instantOf(date: string, time: string, utcOffsetMinutes: number): Date {
  const [year, month, day] = date.split("-").map(Number);
  const minutes = minutesOfDay(time);
  // Date.UTC builds the local wall-clock time; subtracting the offset converts it to UTC.
  return new Date(
    Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1, 0, 0, 0, 0) +
      (minutes - utcOffsetMinutes) * 60_000,
  );
}

/**
 * Derives the monitoring status.
 *
 * Order matters and is deliberate:
 *
 * 1. Stored facts win. A cancelled class is cancelled whatever the clock says.
 * 2. A submitted register is submitted — even for a class that has not ended yet, which
 *    happens when a faculty member records a register early or a make-up class is entered
 *    in advance.
 * 3. A draft is a draft, because it is already actionable.
 * 4. Only then does the clock decide.
 */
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

/** True when the status means "the faculty member still owes this register". */
export function isOutstanding(status: MonitoringStatus): boolean {
  return status === "draft" || status === "pending" || status === "awaiting_submission";
}

/** True when the class has not started yet. */
export function isUpcoming(status: MonitoringStatus): boolean {
  return status === "upcoming";
}

/**
 * The reminder stage a class has reached.
 *
 * Three stages, escalating. `null` means no reminder is due.
 *
 * The stages are cumulative thresholds measured from the **scheduled end time**, not from
 * the previous reminder. That makes the policy idempotent: running the monitor every five
 * minutes, or once after a six-hour outage, produces the same stage for the same class.
 * If stages were measured from each other, a missed run would skip a stage or replay one.
 */
export type ReminderStage = "first" | "second" | "daily";

export interface ReminderPolicy {
  /**
   * Minutes after the scheduled end for the first reminder.
   *
   * This is the same window as the submission grace period, by necessity: a class only
   * becomes `pending` once its grace expires, and a reminder is only ever issued for a
   * `pending` or `draft` class. If the grace period were longer than this value, the first
   * reminder could never fire — the class would still be `awaiting_submission` at the
   * moment the reminder was due. Configuration validation therefore requires
   * `graceMinutes <= firstReminderMinutes`.
   */
  readonly firstReminderMinutes: number;
  /** Minutes after the scheduled end for the second reminder. */
  readonly secondReminderMinutes: number;
  /** Local time of the daily summary, "HH:mm". */
  readonly dailySummaryTime: string;
}

export const DEFAULT_REMINDER_POLICY: ReminderPolicy = {
  firstReminderMinutes: 15,
  secondReminderMinutes: 120,
  dailySummaryTime: "18:00",
};

/**
 * The submission grace period, in minutes.
 *
 * Deliberately equal to `firstReminderMinutes` rather than a separate setting. They describe
 * the same moment from two directions — "how long do we wait before calling this overdue?"
 * and "when do we first chase it?" — and exposing both invites a configuration where one
 * contradicts the other.
 */
export const DEFAULT_GRACE_MINUTES = DEFAULT_REMINDER_POLICY.firstReminderMinutes;

/**
 * Which stage, if any, is due now.
 *
 * Only the **highest** reached stage is returned. That is what stops the monitor from
 * re-sending the first reminder on every cycle after it has already been sent: by the time
 * two hours have passed the answer is `second`, and once `second` has been delivered the
 * caller records it and the dedupe key prevents a repeat.
 *
 * `daily` is never returned here — a daily summary is a digest across many classes and is
 * handled by its own pass, because it is not tied to one occurrence's timeline.
 */
export function dueReminderStage(
  input: MonitoringInput,
  policy: ReminderPolicy,
): Exclude<ReminderStage, "daily"> | null {
  const status = deriveMonitoringStatus(input);
  // Only an outstanding register is chased. A submitted or cancelled class is never chased,
  // and a class still inside its grace period has not yet earned a reminder.
  if (status !== "pending" && status !== "draft") return null;

  const end = instantOf(input.date, input.endTime, input.utcOffsetMinutes);
  const elapsedMinutes = (input.now.getTime() - end.getTime()) / 60_000;

  if (elapsedMinutes >= policy.secondReminderMinutes) return "second";
  if (elapsedMinutes >= policy.firstReminderMinutes) return "first";
  return null;
}

/**
 * Whether the daily summary is due.
 *
 * Fires once per day, at or after the configured local time, and only when at least one
 * class is outstanding — an empty digest is not worth a notification.
 */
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

/**
 * A human sentence for a status, used by the dashboard and the notification body.
 *
 * Kept here rather than in the client so the API and the UI cannot describe the same state
 * in two different ways.
 */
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

/** The student-facing wording: a class waiting on faculty is not an absence. */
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