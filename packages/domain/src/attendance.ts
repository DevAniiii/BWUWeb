import type { AttendancePolicy, AttendanceRecovery, AttendanceStanding } from "@ams/contracts";

/**
 * Attendance arithmetic.
 *
 * This module is deliberately pure: no database, no clock, no I/O. Every rule an
 * institution can change lives in the `AttendancePolicy` value that is passed in,
 * which is what allows the same deployed binary to serve a university that counts
 * late arrivals as present and one that does not.
 *
 * ## The rules being implemented
 *
 * A class session is *conducted* when it was actually held. A cancelled class was
 * never held, so it is removed from every calculation for every student — it is
 * not an absence.
 *
 * Among conducted classes a mark is one of:
 *
 * | Mark    | Counts as attended?                     | Counts in the denominator?        |
 * |---------|-----------------------------------------|-----------------------------------|
 * | present | yes                                     | yes                               |
 * | late    | policy: `lateCountsAsPresent`           | yes                               |
 * | absent  | no                                      | yes                               |
 * | excused | no                                      | policy: `excusedExcludedFromConducted` |
 *
 * The overall figure for a student is `attended ÷ conducted` summed across every
 * subject. It is emphatically **not** the mean of the per-subject percentages:
 * averaging would let a subject with one class carry the same weight as a subject
 * with forty, which no institution accepts.
 */

/** Raw per-student mark counts for a set of sessions. */
export interface AttendanceTally {
  readonly present: number;
  readonly absent: number;
  readonly late: number;
  readonly excused: number;
  /** Cancelled sessions, which are excluded from the denominator entirely. */
  readonly cancelled: number;
}

/** A tally reduced to the two numbers every percentage is built from. */
export interface EffectiveAttendance {
  /** Classes that count in the denominator. */
  readonly conducted: number;
  /** Classes credited as attended under the policy. */
  readonly attended: number;
  /** Conducted classes not credited as attended. */
  readonly missed: number;
  /** Conducted classes removed because an excused absence is excluded. */
  readonly excusedExcluded: number;
}

export const EMPTY_TALLY: AttendanceTally = {
  present: 0,
  absent: 0,
  late: 0,
  excused: 0,
  cancelled: 0,
};

export function addTallies(...tallies: readonly AttendanceTally[]): AttendanceTally {
  return tallies.reduce<AttendanceTally>(
    (acc, tally) => ({
      present: acc.present + tally.present,
      absent: acc.absent + tally.absent,
      late: acc.late + tally.late,
      excused: acc.excused + tally.excused,
      cancelled: acc.cancelled + tally.cancelled,
    }),
    EMPTY_TALLY,
  );
}

/**
 * Applies the policy to a tally.
 *
 * A negative count is clamped to zero rather than propagated: counts come from
 * aggregation pipelines, and a defensive clamp here is cheaper than discovering a
 * negative denominator three layers up.
 */
export function applyPolicy(tally: AttendanceTally, policy: AttendancePolicy): EffectiveAttendance {
  const present = Math.max(0, tally.present);
  const absent = Math.max(0, tally.absent);
  const late = Math.max(0, tally.late);
  const excused = Math.max(0, tally.excused);

  const attended = present + (policy.lateCountsAsPresent ? late : 0);
  const excusedExcluded = policy.excusedExcludedFromConducted ? excused : 0;
  const conducted = present + absent + late + excused - excusedExcluded;

  return {
    conducted,
    attended,
    missed: conducted - attended,
    excusedExcluded,
  };
}

/** Rounding helper kept local so the domain package has no runtime dependency. */
function round(value: number, precision: number): number {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
}

/**
 * Attendance percentage, or `null` when no class has been conducted.
 *
 * Returning `null` rather than `0` is a correctness requirement, not a style
 * choice: a student three weeks into a term with no classes held is not at 0%
 * attendance, and showing that would generate false shortage warnings.
 */
export function attendancePercentage(
  tally: AttendanceTally,
  policy: AttendancePolicy,
  precision = 2,
): number | null {
  const { conducted, attended } = applyPolicy(tally, policy);
  if (conducted <= 0) return null;
  return round((attended / conducted) * 100, precision);
}

/**
 * How many further classes the student must attend — or may miss — to sit exactly
 * on the requirement.
 *
 * Derivation, with `A` attended, `C` conducted and `r` the required fraction:
 *
 * - To *reach* the requirement, `n` consecutive future classes must satisfy
 *   `(A + n) / (C + n) ≥ r`, hence `n ≥ (rC − A) / (1 − r)`.
 * - To *stay* at the requirement while missing `m` classes,
 *   `A / (C + m) ≥ r`, hence `m ≤ (A − rC) / r`.
 *
 * Both bounds are exact and are rounded in the direction that keeps the student
 * safely on the correct side (`ceil` for required classes, `floor` for tolerable
 * absences) so the advice is never optimistic.
 */
export function attendanceRecovery(
  tally: AttendanceTally,
  policy: AttendancePolicy,
): AttendanceRecovery {
  const { conducted, attended } = applyPolicy(tally, policy);
  const requiredFraction = policy.minimumAttendancePercentage / 100;

  if (conducted <= 0) {
    // Nothing has been held yet, so nothing is owed and nothing can be missed.
    return {
      classesNeededToRecover: 0,
      isRecoverable: true,
      classesCanStillMiss: null,
      marginPercentagePoints: 0,
    };
  }

  const current = attended / conducted;
  const marginPercentagePoints = round((current - requiredFraction) * 100, 2);

  if (requiredFraction <= 0) {
    return {
      classesNeededToRecover: 0,
      isRecoverable: true,
      classesCanStillMiss: null,
      marginPercentagePoints,
    };
  }

  if (current >= requiredFraction - 1e-9) {
    // Requirement met: report how much slack remains before it would be lost.
    const tolerable = Math.floor((attended - requiredFraction * conducted) / requiredFraction);
    return {
      classesNeededToRecover: 0,
      isRecoverable: true,
      classesCanStillMiss: Math.max(0, tolerable),
      marginPercentagePoints,
    };
  }

  if (requiredFraction >= 1) {
    // A 100% requirement can only be met by a student who has never missed a class.
    return {
      classesNeededToRecover: null,
      isRecoverable: false,
      classesCanStillMiss: 0,
      marginPercentagePoints,
    };
  }

  const needed = Math.ceil((requiredFraction * conducted - attended) / (1 - requiredFraction));
  return {
    classesNeededToRecover: needed,
    isRecoverable: true,
    classesCanStillMiss: 0,
    marginPercentagePoints,
  };
}

/**
 * Standing relative to the requirement.
 *
 * `warning` exists so the UI can distinguish "at risk" from "already ineligible".
 * The margin is policy-driven and defaults to five percentage points; it is not
 * hard-coded because a 90% institution and a 65% institution have very different
 * notions of "close".
 */
export function attendanceStanding(
  tally: AttendanceTally,
  policy: AttendancePolicy,
): AttendanceStanding {
  const percentage = attendancePercentage(tally, policy);
  if (percentage === null) return "no_data";
  if (percentage < policy.minimumAttendancePercentage) return "short";
  if (percentage < policy.minimumAttendancePercentage + policy.shortageWarningMarginPercent) {
    return "warning";
  }
  return "sufficient";
}

export interface AttendanceOutcome extends EffectiveAttendance {
  readonly tally: AttendanceTally;
  readonly percentage: number | null;
  readonly requiredPercentage: number;
  readonly standing: AttendanceStanding;
  readonly recovery: AttendanceRecovery;
}

/** One call that produces every derived attendance value the UI needs. */
export function summariseAttendance(tally: AttendanceTally, policy: AttendancePolicy): AttendanceOutcome {
  return {
    tally,
    ...applyPolicy(tally, policy),
    percentage: attendancePercentage(tally, policy),
    requiredPercentage: policy.minimumAttendancePercentage,
    standing: attendanceStanding(tally, policy),
    recovery: attendanceRecovery(tally, policy),
  };
}

/**
 * True when the tally contains only cancelled sessions. Used to render "class
 * cancelled" instead of an attendance figure on history rows.
 */
export function isFullyCancelled(tally: AttendanceTally): boolean {
  return (
    tally.present === 0 && tally.absent === 0 && tally.late === 0 && tally.excused === 0
  );
}

/**
 * Converts a persisted attendance status into the tally bucket it belongs to.
 * Keeping this mapping here prevents statuses from being double-counted in a
 * reporting pipeline that forgot to exclude cancelled sessions.
 */
export function statusToTallyKey(
  status: "present" | "absent" | "late" | "excused",
): keyof Omit<AttendanceTally, "cancelled"> {
  return status;
}
