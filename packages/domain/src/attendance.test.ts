import { describe, expect, it } from "vitest";

import { DEFAULT_ATTENDANCE_POLICY, type AttendancePolicy } from "@ams/contracts";

import {
  addTallies,
  applyPolicy,
  attendancePercentage,
  attendanceRecovery,
  attendanceStanding,
  summariseAttendance,
  type AttendanceTally,
} from "./attendance.js";

const tally = (partial: Partial<AttendanceTally>): AttendanceTally => ({
  present: 0,
  absent: 0,
  late: 0,
  excused: 0,
  cancelled: 0,
  ...partial,
});

const policy = (overrides: Partial<AttendancePolicy> = {}): AttendancePolicy => ({
  ...DEFAULT_ATTENDANCE_POLICY,
  ...overrides,
});

describe("applyPolicy", () => {
  it("credits late arrivals as attended by default and keeps them separable", () => {
    const result = applyPolicy(tally({ present: 10, late: 2, absent: 3 }), policy());
    expect(result.conducted).toBe(15);
    expect(result.attended).toBe(12);
    expect(result.missed).toBe(3);
  });

  it("does not credit late arrivals when the institution configures otherwise", () => {
    const result = applyPolicy(
      tally({ present: 10, late: 2, absent: 3 }),
      policy({ lateCountsAsPresent: false }),
    );
    expect(result.conducted).toBe(15);
    expect(result.attended).toBe(10);
  });

  it("removes excused absences from the denominator by default", () => {
    const result = applyPolicy(tally({ present: 10, absent: 5, excused: 3 }), policy());
    expect(result.conducted).toBe(15);
    expect(result.excusedExcluded).toBe(3);
  });

  it("counts excused absences against the student when configured to", () => {
    const result = applyPolicy(
      tally({ present: 10, absent: 5, excused: 3 }),
      policy({ excusedExcludedFromConducted: false }),
    );
    expect(result.conducted).toBe(18);
    expect(result.attended).toBe(10);
  });

  it("excludes cancelled sessions from every calculation", () => {
    // Cancelled classes are represented at the session level; the tally only
    // receives them so they can be reported, never counted.
    const result = applyPolicy(tally({ present: 4, cancelled: 9 }), policy());
    expect(result.conducted).toBe(4);
  });

  it("clamps negative counts produced by a faulty aggregation", () => {
    const result = applyPolicy(tally({ present: -5, absent: 3 }), policy());
    expect(result.conducted).toBe(3);
    expect(result.attended).toBe(0);
  });
});

describe("attendancePercentage", () => {
  it("returns null, not zero, when no class has been conducted", () => {
    expect(attendancePercentage(tally({ cancelled: 3 }), policy())).toBeNull();
    expect(attendancePercentage(tally({}), policy())).toBeNull();
    expect(attendanceStanding(tally({}), policy())).toBe("no_data");
  });

  it("computes attended over conducted rather than averaging subjects", () => {
    expect(attendancePercentage(tally({ present: 3, absent: 1 }), policy())).toBe(75);
  });

  it("rounds to two decimals", () => {
    expect(attendancePercentage(tally({ present: 2, absent: 1 }), policy())).toBe(66.67);
  });
});

describe("attendanceRecovery", () => {
  it("reports how many consecutive classes are required to reach the threshold", () => {
    // 60 attended of 100 conducted = 60%. To reach 75%, n must satisfy
    // (60 + n) / (100 + n) >= 0.75  →  n >= 60.
    const recovery = attendanceRecovery(tally({ present: 60, absent: 40 }), policy());
    expect(recovery.classesNeededToRecover).toBe(60);
    expect(recovery.isRecoverable).toBe(true);
    expect(recovery.marginPercentagePoints).toBe(-15);
  });

  it("reports zero when the requirement is already met", () => {
    const recovery = attendanceRecovery(tally({ present: 80, absent: 20 }), policy());
    expect(recovery.classesNeededToRecover).toBe(0);
    expect(recovery.marginPercentagePoints).toBe(5);
  });

  it("reports how many further absences the student can absorb", () => {
    // 80/100 with a 75% requirement: m <= (80 - 75) / 0.75 = 6.67 → 6 classes.
    const recovery = attendanceRecovery(tally({ present: 80, absent: 20 }), policy());
    expect(recovery.classesCanStillMiss).toBe(6);
  });

  it("verifies the recovery bound is exact at the boundary", () => {
    const recovery = attendanceRecovery(tally({ present: 60, absent: 40 }), policy());
    const needed = recovery.classesNeededToRecover ?? 0;
    const after = (60 + needed) / (100 + needed);
    expect(after).toBeGreaterThanOrEqual(0.75);
    // One class fewer must still be short, otherwise the estimate is not minimal.
    const before = (60 + needed - 1) / (100 + needed - 1);
    expect(before).toBeLessThan(0.75);
  });

  it("verifies the tolerable-absence bound is exact at the boundary", () => {
    const recovery = attendanceRecovery(tally({ present: 80, absent: 20 }), policy());
    const canMiss = recovery.classesCanStillMiss ?? 0;
    expect(80 / (100 + canMiss)).toBeGreaterThanOrEqual(0.75);
    expect(80 / (100 + canMiss + 1)).toBeLessThan(0.75);
  });

  it("marks a 100% requirement as unreachable once any class is missed", () => {
    const recovery = attendanceRecovery(
      tally({ present: 9, absent: 1 }),
      policy({ minimumAttendancePercentage: 100 }),
    );
    expect(recovery.isRecoverable).toBe(false);
    expect(recovery.classesNeededToRecover).toBeNull();
  });

  it("treats a perfect record as satisfying a 100% requirement", () => {
    const recovery = attendanceRecovery(
      tally({ present: 10 }),
      policy({ minimumAttendancePercentage: 100 }),
    );
    expect(recovery.classesNeededToRecover).toBe(0);
    expect(recovery.isRecoverable).toBe(true);
    expect(recovery.classesCanStillMiss).toBe(0);
  });

  it("reports an unbounded tolerance when the requirement is zero", () => {
    const recovery = attendanceRecovery(
      tally({ present: 1, absent: 9 }),
      policy({ minimumAttendancePercentage: 0 }),
    );
    expect(recovery.classesCanStillMiss).toBeNull();
    expect(recovery.isRecoverable).toBe(true);
  });

  it("handles a term with no conducted classes", () => {
    const recovery = attendanceRecovery(tally({}), policy());
    expect(recovery.classesNeededToRecover).toBe(0);
    expect(recovery.isRecoverable).toBe(true);
  });
});

describe("attendanceStanding", () => {
  it("distinguishes short, warning and sufficient", () => {
    expect(attendanceStanding(tally({ present: 50, absent: 50 }), policy())).toBe("short");
    // 77% is above the 75% requirement but inside the 5-point warning margin.
    expect(attendanceStanding(tally({ present: 77, absent: 23 }), policy())).toBe("warning");
    expect(attendanceStanding(tally({ present: 95, absent: 5 }), policy())).toBe("sufficient");
  });

  it("respects a configured warning margin", () => {
    const strict = policy({ shortageWarningMarginPercent: 0 });
    expect(attendanceStanding(tally({ present: 76, absent: 24 }), strict)).toBe("sufficient");
  });
});

describe("summariseAttendance", () => {
  it("produces every derived value from one tally", () => {
    const outcome = summariseAttendance(tally({ present: 30, absent: 10, late: 5 }), policy());
    expect(outcome.conducted).toBe(45);
    expect(outcome.attended).toBe(35);
    expect(outcome.percentage).toBe(77.78);
    expect(outcome.requiredPercentage).toBe(75);
    expect(outcome.standing).toBe("warning");
    expect(outcome.recovery.classesCanStillMiss).toBe(1);
  });
});

describe("addTallies", () => {
  it("sums counts positionally without mutating inputs", () => {
    const a = tally({ present: 1, absent: 2 });
    const b = tally({ present: 3, late: 1, cancelled: 4 });
    const sum = addTallies(a, b);
    expect(sum).toEqual({ present: 4, absent: 2, late: 1, excused: 0, cancelled: 4 });
    expect(a.present).toBe(1);
  });

  it("returns a zero tally for no inputs", () => {
    expect(addTallies()).toEqual({ present: 0, absent: 0, late: 0, excused: 0, cancelled: 0 });
  });
});
