import type { AttendancePolicy, AttendanceRecovery, AttendanceStanding } from "@ams/contracts";


export interface AttendanceTally {
  readonly present: number;
  readonly absent: number;
  readonly late: number;
  readonly excused: number;
  readonly cancelled: number;
}

export interface EffectiveAttendance {
  readonly conducted: number;
  readonly attended: number;
  readonly missed: number;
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

function round(value: number, precision: number): number {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
}

export function attendancePercentage(
  tally: AttendanceTally,
  policy: AttendancePolicy,
  precision = 2,
): number | null {
  const { conducted, attended } = applyPolicy(tally, policy);
  if (conducted <= 0) return null;
  return round((attended / conducted) * 100, precision);
}

export function attendanceRecovery(
  tally: AttendanceTally,
  policy: AttendancePolicy,
): AttendanceRecovery {
  const { conducted, attended } = applyPolicy(tally, policy);
  const requiredFraction = policy.minimumAttendancePercentage / 100;

  if (conducted <= 0) {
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
    const tolerable = Math.floor((attended - requiredFraction * conducted) / requiredFraction);
    return {
      classesNeededToRecover: 0,
      isRecoverable: true,
      classesCanStillMiss: Math.max(0, tolerable),
      marginPercentagePoints,
    };
  }

  if (requiredFraction >= 1) {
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

export function isFullyCancelled(tally: AttendanceTally): boolean {
  return (
    tally.present === 0 && tally.absent === 0 && tally.late === 0 && tally.excused === 0
  );
}

export function statusToTallyKey(
  status: "present" | "absent" | "late" | "excused",
): keyof Omit<AttendanceTally, "cancelled"> {
  return status;
}
