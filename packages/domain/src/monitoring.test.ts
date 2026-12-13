import { describe, expect, it } from "vitest";

import {
  DEFAULT_REMINDER_POLICY,
  deriveMonitoringStatus,
  dueReminderStage,
  instantOf,
  isDailySummaryDue,
  isOutstanding,
  minutesOfDay,
  type MonitoringInput,
} from "./monitoring.js";

/**
 * The monitoring rules, tested at their boundaries.
 *
 * Every case states the clock explicitly, so a failure names the exact situation that is
 * wrong. The brief lists the scenarios this feature must handle; each one is a case here,
 * with the exception of the ones that require a database (duplicate prevention, restart
 * recovery) which live in the API's own tests.
 *
 * The institution is on IST (+330) throughout, matching the seeded configuration. A class
 * at 11:30 local is therefore 06:00 UTC, which is what the expected instants below reflect.
 */

const IST = 330;

/** Builds an input for a 11:30–12:30 IST class on 2026-03-10. */
function input(overrides: Partial<MonitoringInput> = {}): MonitoringInput {
  return {
    occurrenceState: "scheduled",
    date: "2026-03-10",
    startTime: "11:30",
    endTime: "12:30",
    sessionState: "none",
    graceMinutes: 15,
    now: instantOf("2026-03-10", "12:00", IST),
    utcOffsetMinutes: IST,
    ...overrides,
  };
}

/** A UTC instant for a given local wall-clock time on the class's date. */
function at(time: string): Date {
  return instantOf("2026-03-10", time, IST);
}

describe("instantOf", () => {
  it("converts a local wall-clock time to the correct UTC instant", () => {
    // 11:30 IST is 06:00 UTC.
    expect(instantOf("2026-03-10", "11:30", IST).toISOString()).toBe("2026-03-10T06:00:00.000Z");
  });

  it("treats a zero offset as UTC", () => {
    expect(instantOf("2026-03-10", "00:00", 0).toISOString()).toBe("2026-03-10T00:00:00.000Z");
  });

  it("parses minutes since midnight", () => {
    expect(minutesOfDay("00:00")).toBe(0);
    expect(minutesOfDay("11:30")).toBe(690);
    expect(minutesOfDay("23:59")).toBe(1439);
  });
});

describe("deriveMonitoringStatus", () => {
  it("is upcoming before the class starts", () => {
    expect(deriveMonitoringStatus(input({ now: at("11:29") }))).toBe("upcoming");
  });

  it("is in progress between start and end", () => {
    expect(deriveMonitoringStatus(input({ now: at("11:30") }))).toBe("in_progress");
    expect(deriveMonitoringStatus(input({ now: at("12:29") }))).toBe("in_progress");
  });

  it("is awaiting submission inside the grace period", () => {
    // Ended at 12:30, grace 15 minutes, so 12:44 is still inside it.
    expect(deriveMonitoringStatus(input({ now: at("12:31") }))).toBe("awaiting_submission");
    expect(deriveMonitoringStatus(input({ now: at("12:44") }))).toBe("awaiting_submission");
  });

  it("is not pending at the exact end of the grace period", () => {
    // The boundary is exclusive: 12:45 is the first overdue instant.
    expect(deriveMonitoringStatus(input({ now: at("12:45") }))).toBe("pending");
  });

  it("is pending once the grace period has expired", () => {
    expect(deriveMonitoringStatus(input({ now: at("15:00") }))).toBe("pending");
  });

  it("is submitted when attendance was recorded, even before the class ends", () => {
    expect(deriveMonitoringStatus(input({ sessionState: "submitted", now: at("11:45") }))).toBe(
      "submitted",
    );
  });

  it("is draft when a register exists but was not submitted", () => {
    // A draft strongly outranks the clock: the useful message is "finish it".
    expect(deriveMonitoringStatus(input({ sessionState: "draft", now: at("15:00") }))).toBe("draft");
    expect(deriveMonitoringStatus(input({ sessionState: "draft", now: at("11:45") }))).toBe("draft");
  });

  it("is cancelled whenever the occurrence was cancelled", () => {
    expect(
      deriveMonitoringStatus(input({ occurrenceState: "cancelled", now: at("15:00") })),
    ).toBe("cancelled");
  });

  it("is rescheduled whenever the occurrence was moved", () => {
    expect(
      deriveMonitoringStatus(input({ occurrenceState: "rescheduled", now: at("15:00") })),
    ).toBe("rescheduled");
  });

  it("never reports a cancelled class as pending, whatever the clock says", () => {
    const status = deriveMonitoringStatus(
      input({ occurrenceState: "cancelled", sessionState: "none", now: at("23:00") }),
    );
    expect(status).toBe("cancelled");
    expect(isOutstanding(status)).toBe(false);
  });

  it("does not treat a draft as a completed submission", () => {
    const status = deriveMonitoringStatus(input({ sessionState: "draft", now: at("16:00") }));
    expect(status).not.toBe("submitted");
    expect(isOutstanding(status)).toBe(true);
  });

  it("distinguishes two classes of the same subject on the same day by handling each input", () => {
    // The occurrence identity is what separates them; the derivation is per-occurrence, so
    // one may be submitted while the other is pending.
    const periodThree = input({ startTime: "09:00", endTime: "10:00", now: at("16:00") });
    const periodFive = input({
      startTime: "14:00",
      endTime: "15:00",
      sessionState: "submitted",
      now: at("16:00"),
    });
    expect(deriveMonitoringStatus(periodThree)).toBe("pending");
    expect(deriveMonitoringStatus(periodFive)).toBe("submitted");
  });
});

describe("dueReminderStage", () => {
  const policy = DEFAULT_REMINDER_POLICY;

  it("sends nothing while the class has not ended", () => {
    expect(dueReminderStage(input({ now: at("12:00") }), policy)).toBeNull();
  });

  it("sends nothing inside the grace period", () => {
    expect(dueReminderStage(input({ now: at("12:40") }), policy)).toBeNull();
  });

  it("sends nothing before the first reminder threshold", () => {
    // Ends 12:30; the first reminder is at 15 minutes, i.e. 12:45.
    expect(dueReminderStage(input({ now: at("12:44") }), policy)).toBeNull();
  });

  it("sends the first reminder at its threshold", () => {
    expect(dueReminderStage(input({ now: at("12:45") }), policy)).toBe("first");
  });

  it("escalates to the second reminder after two hours", () => {
    expect(dueReminderStage(input({ now: at("14:30") }), policy)).toBe("second");
    expect(dueReminderStage(input({ now: at("18:00") }), policy)).toBe("second");
  });

  it("never returns the first stage once the second is due", () => {
    // This is what makes repeated runs idempotent: the stage is a function of elapsed time
    // since the scheduled end, not of how many times the monitor has run.
    for (const time of ["14:30", "15:00", "20:00"]) {
      expect(dueReminderStage(input({ now: at(time) }), policy)).toBe("second");
    }
  });

  it("sends nothing for a submitted register", () => {
    expect(dueReminderStage(input({ sessionState: "submitted", now: at("18:00") }), policy)).toBeNull();
  });

  it("sends nothing for a cancelled class", () => {
    expect(
      dueReminderStage(input({ occurrenceState: "cancelled", now: at("18:00") }), policy),
    ).toBeNull();
  });

  it("still chases an abandoned draft", () => {
    expect(dueReminderStage(input({ sessionState: "draft", now: at("14:30") }), policy)).toBe("second");
  });

  it("respects a reconfigured policy", () => {
    const custom = { ...policy, firstReminderMinutes: 5, secondReminderMinutes: 30 };
    // The grace period must shrink with the first threshold, or the class is not yet
    // pending when the reminder is due.
    const fastGrace = { graceMinutes: 5 };
    expect(dueReminderStage(input({ now: at("12:35"), ...fastGrace }), custom)).toBe("first");
    expect(dueReminderStage(input({ now: at("13:00"), ...fastGrace }), custom)).toBe("second");
  });

  it("issues no early reminder when the grace period outlasts the first threshold", () => {
    /**
     * This documents a real coupling rather than a quirk. If an administrator sets a
     * one-hour grace period but leaves the first reminder at fifteen minutes, the class is
     * not yet "pending" when the reminder would fire — so nothing is sent until the class
     * actually becomes overdue. That is the correct, conservative behaviour; the
     * settings screen warns about the combination.
     */
    const longGrace = { graceMinutes: 60 };
    expect(dueReminderStage(input({ now: at("12:45"), ...longGrace }), policy)).toBeNull();
    // Once the grace finally expires, the highest reached stage is sent immediately.
    expect(dueReminderStage(input({ now: at("13:30"), ...longGrace }), policy)).toBe("first");
  });
});

describe("isDailySummaryDue", () => {
  const policy = DEFAULT_REMINDER_POLICY;

  it("is not due before the configured time", () => {
    const result = isDailySummaryDue(
      { now: at("17:59"), utcOffsetMinutes: IST, lastSummaryDate: null, outstandingCount: 3 },
      policy,
    );
    expect(result.due).toBe(false);
    expect(result.localDate).toBe("2026-03-10");
  });

  it("is due at the configured time when work is outstanding", () => {
    expect(
      isDailySummaryDue(
        { now: at("18:00"), utcOffsetMinutes: IST, lastSummaryDate: null, outstandingCount: 2 },
        policy,
      ).due,
    ).toBe(true);
  });

  it("is not due twice on the same day", () => {
    expect(
      isDailySummaryDue(
        { now: at("19:00"), utcOffsetMinutes: IST, lastSummaryDate: "2026-03-10", outstandingCount: 2 },
        policy,
      ).due,
    ).toBe(false);
  });

  it("is not due when nothing is outstanding", () => {
    expect(
      isDailySummaryDue(
        { now: at("18:00"), utcOffsetMinutes: IST, lastSummaryDate: null, outstandingCount: 0 },
        policy,
      ).due,
    ).toBe(false);
  });

  it("reports the local date, not the UTC date", () => {
    // 2026-03-10T20:00Z is already 2026-03-11 01:30 in IST.
    const result = isDailySummaryDue(
      {
        now: new Date("2026-03-10T20:00:00.000Z"),
        utcOffsetMinutes: IST,
        lastSummaryDate: null,
        outstandingCount: 1,
      },
      policy,
    );
    expect(result.localDate).toBe("2026-03-11");
  });
});

describe("isOutstanding", () => {
  it("marks only statuses that owe a register", () => {
    expect(isOutstanding("pending")).toBe(true);
    expect(isOutstanding("draft")).toBe(true);
    expect(isOutstanding("awaiting_submission")).toBe(true);
    expect(isOutstanding("submitted")).toBe(false);
    expect(isOutstanding("cancelled")).toBe(false);
    expect(isOutstanding("upcoming")).toBe(false);
    expect(isOutstanding("in_progress")).toBe(false);
  });
});