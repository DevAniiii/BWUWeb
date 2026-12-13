import { describe, expect, it } from "vitest";

import {
  DEFAULT_ASSESSMENT_SCHEME,
  assessmentSchemeSchema,
  type AssessmentScheme,
  type ResultStatus,
} from "@ams/contracts";

import {
  aggregateInternalTotal,
  findComponentForType,
  markPercentage,
  validateMark,
  type AssessmentResultInput,
} from "./assessment.js";

let counter = 0;
function result(
  componentKey: string,
  maxMarks: number,
  status: ResultStatus,
  marks: number | null,
  overrides: Partial<AssessmentResultInput> = {},
): AssessmentResultInput {
  counter += 1;
  return {
    assessmentId: `a${counter}`,
    componentKey,
    type: componentKey === "assignments" ? "assignment" : (componentKey as "ct1" | "ct2"),
    title: `${componentKey} #${counter}`,
    sequence: counter,
    maxMarks,
    status,
    marks,
    isPublished: true,
    ...overrides,
  };
}

const scheme = DEFAULT_ASSESSMENT_SCHEME;

describe("aggregateInternalTotal — default scheme (CT-1 15, CT-2 15, best 2 of 3 assignments 20)", () => {
  it("computes a weighted total across components", () => {
    const { components, internalTotal } = aggregateInternalTotal({
      scheme,
      results: [
        result("ct1", 20, "graded", 16), // 80% → 12.0
        result("ct2", 20, "graded", 12), // 60% →  9.0
        result("assignments", 10, "graded", 8),
        result("assignments", 10, "graded", 6),
        result("assignments", 10, "graded", 10), // best two: 10, 8 → 90% → 18.0
      ],
    });

    expect(components.map((c) => c.achievedPercent)).toEqual([80, 60, 90]);
    expect(internalTotal.achieved).toBe(39);
    expect(internalTotal.maximum).toBe(50);
    expect(internalTotal.percentage).toBe(78);
    expect(internalTotal.isComplete).toBe(true);
  });

  it("takes the best N by ratio when maximum marks differ", () => {
    const custom: AssessmentScheme = assessmentSchemeSchema.parse({
      components: [
        {
          key: "assignments",
          type: "assignment",
          label: "Assignments",
          weightagePercent: 20,
          defaultMaxMarks: 10,
          requiredCount: 3,
          bestOfCount: 2,
        },
      ],
    });
    const { components } = aggregateInternalTotal({
      scheme: custom,
      results: [
        result("assignments", 10, "graded", 5), // 50%
        result("assignments", 100, "graded", 80), // 80% — best
        result("assignments", 20, "graded", 18), // 90% — best
      ],
    });
    // Best two by ratio are 90% and 80% → 98 of 120 → 81.67%.
    expect(components[0]?.achievedPercent).toBeCloseTo(81.6667, 3);
  });
});

describe("aggregateInternalTotal — missing marks are never silently zero", () => {
  it("excludes not_graded from the denominator and flags the component incomplete", () => {
    const { components, internalTotal } = aggregateInternalTotal({
      scheme,
      results: [
        result("ct1", 20, "graded", 20), // 100%
        result("ct2", 20, "not_graded", null),
        result("assignments", 10, "not_graded", null),
      ],
    });

    const ct1 = components.find((c) => c.componentKey === "ct1");
    const ct2 = components.find((c) => c.componentKey === "ct2");

    expect(ct1?.achievedPercent).toBe(100);
    // Not graded must not be scored as 0/20 = 0%.
    expect(ct2?.achievedPercent).toBeNull();
    expect(ct2?.pendingCount).toBe(1);
    expect(ct2?.isComplete).toBe(false);
    expect(ct2?.notes.join(" ")).toMatch(/not yet graded/i);
    expect(internalTotal.isComplete).toBe(false);
    expect(internalTotal.notes.join(" ")).toMatch(/provisional/i);
  });

  it("scores an absent assessment as zero when the component is configured to", () => {
    const { components } = aggregateInternalTotal({
      scheme,
      results: [
        result("ct1", 20, "absent", null),
        result("ct2", 20, "graded", 20),
        result("assignments", 10, "graded", 10),
        result("assignments", 10, "graded", 10),
        result("assignments", 10, "graded", 10),
      ],
    });

    const ct1 = components.find((c) => c.componentKey === "ct1");
    expect(ct1?.achievedPercent).toBe(0);
    // Absent is a decided outcome, not outstanding work.
    expect(ct1?.pendingCount).toBe(0);
    expect(ct1?.isComplete).toBe(true);
    expect(ct1?.notes.join(" ")).toMatch(/counted as zero/i);
  });

  it("distinguishes an awarded zero from a missing mark", () => {
    const awardedZero = aggregateInternalTotal({
      scheme,
      results: [result("ct1", 20, "graded", 0)],
    });
    const notGraded = aggregateInternalTotal({
      scheme,
      results: [result("ct1", 20, "not_graded", null)],
    });

    expect(awardedZero.components[0]?.achievedPercent).toBe(0);
    expect(awardedZero.components[0]?.isComplete).toBe(true);
    expect(notGraded.components[0]?.achievedPercent).toBeNull();
    expect(notGraded.components[0]?.isComplete).toBe(false);
  });

  it("honours an exclude treatment for decided absences", () => {
    const custom: AssessmentScheme = assessmentSchemeSchema.parse({
      components: [
        {
          key: "ct1",
          type: "ct1",
          label: "Class Test 1",
          weightagePercent: 15,
          defaultMaxMarks: 20,
          requiredCount: 1,
          missingTreatment: "exclude",
        },
      ],
    });
    const { components } = aggregateInternalTotal({
      scheme: custom,
      results: [result("ct1", 20, "absent", null), result("ct1", 20, "graded", 20)],
    });
    // Excluded from the denominator but the component can no longer be final.
    expect(components[0]?.achievedPercent).toBe(100);
    expect(components[0]?.isComplete).toBe(false);
  });
});

describe("aggregateInternalTotal — best-of interaction with missing work", () => {
  it("allows an absence to be the dropped assessment under best-of", () => {
    const { components } = aggregateInternalTotal({
      scheme,
      results: [
        result("assignments", 10, "graded", 8),
        result("assignments", 10, "graded", 6),
        result("assignments", 10, "absent", null),
      ],
    });
    const assignments = components.find((c) => c.componentKey === "assignments");
    // Best two of three: 8 and 6, absence discarded, component final.
    expect(assignments?.achievedPercent).toBe(70);
    expect(assignments?.isComplete).toBe(true);
  });

  it("treats best-of as final once enough marks exist, even with one pending", () => {
    const { components } = aggregateInternalTotal({
      scheme,
      results: [
        result("assignments", 10, "graded", 8),
        result("assignments", 10, "graded", 6),
        result("assignments", 10, "not_graded", null),
      ],
    });
    const assignments = components.find((c) => c.componentKey === "assignments");
    expect(assignments?.achievedPercent).toBe(70);
    expect(assignments?.isComplete).toBe(true);
  });

  it("keeps the component provisional when a pending assessment must count", () => {
    const { components } = aggregateInternalTotal({
      scheme,
      results: [
        result("assignments", 10, "graded", 10),
        result("assignments", 10, "absent", null),
        result("assignments", 10, "not_graded", null),
      ],
    });
    const assignments = components.find((c) => c.componentKey === "assignments");
    // The absence absorbs the drop allowance, leaving the pending one outstanding.
    expect(assignments?.isComplete).toBe(false);
    expect(assignments?.pendingCount).toBe(1);
    expect(assignments?.achievedPercent).toBe(100);
  });

  it("reports an incomplete component when fewer assessments exist than required", () => {
    const { components } = aggregateInternalTotal({
      scheme,
      results: [result("assignments", 10, "graded", 9)],
    });
    const assignments = components.find((c) => c.componentKey === "assignments");
    expect(assignments?.isComplete).toBe(false);
    expect(assignments?.notes.join(" ")).toMatch(/1 of 3 recorded/);
  });
});

describe("aggregateInternalTotal — publication filtering", () => {
  it("ignores unpublished results for a student view", () => {
    const { components, internalTotal } = aggregateInternalTotal({
      scheme,
      results: [
        result("ct1", 20, "graded", 18, { isPublished: true }),
        result("ct2", 20, "graded", 18, { isPublished: false }),
      ],
    });
    expect(components.find((c) => c.componentKey === "ct2")?.achievedPercent).toBeNull();
    expect(internalTotal.notes.join(" ")).toMatch(/provisional/i);
  });

  it("includes unpublished results for a faculty view", () => {
    const { internalTotal } = aggregateInternalTotal({
      scheme,
      results: [
        result("ct1", 20, "graded", 18, { isPublished: true }),
        result("ct2", 20, "graded", 18, { isPublished: false }),
      ],
      includeUnpublished: true,
    });
    expect(internalTotal.achieved).toBe(27); // 90% of 15 + 90% of 15
  });
});

describe("aggregateInternalTotal — configuration is respected", () => {
  it("returns null when nothing has been recorded", () => {
    const { internalTotal } = aggregateInternalTotal({ scheme, results: [] });
    expect(internalTotal.achieved).toBeNull();
    expect(internalTotal.percentage).toBeNull();
    expect(internalTotal.isComplete).toBe(false);
  });

  it("keeps the total provisional until every component is published when required", () => {
    const custom: AssessmentScheme = assessmentSchemeSchema.parse({
      components: [
        {
          key: "ct1",
          type: "ct1",
          label: "Class Test 1",
          weightagePercent: 15,
          defaultMaxMarks: 20,
          requiredCount: 1,
        },
      ],
      requireAllComponentsPublished: true,
    });
    const { internalTotal } = aggregateInternalTotal({
      scheme: custom,
      results: [result("ct1", 20, "graded", 20, { isPublished: false })],
      includeUnpublished: true,
    });
    expect(internalTotal.isComplete).toBe(false);
    expect(internalTotal.componentsPublished).toBe(0);
  });

  it("applies the configured rounding mode", () => {
    const floor: AssessmentScheme = assessmentSchemeSchema.parse({
      components: [
        {
          key: "ct1",
          type: "ct1",
          label: "Class Test 1",
          weightagePercent: 100,
          defaultMaxMarks: 3,
          requiredCount: 1,
        },
      ],
      rounding: "floor",
      roundingPrecision: 2,
    });
    const { internalTotal } = aggregateInternalTotal({
      scheme: floor,
      results: [result("ct1", 3, "graded", 2)],
    });
    expect(internalTotal.achieved).toBe(66.66);
  });
});

describe("validateMark", () => {
  it("accepts a mark within the maximum", () => {
    expect(validateMark(17, 20, "graded")).toBeNull();
    expect(validateMark(0, 20, "graded")).toBeNull();
    expect(validateMark(20, 20, "graded")).toBeNull();
  });

  it("rejects a mark above the maximum", () => {
    expect(validateMark(21, 20, "graded")).toMatch(/maximum/i);
  });

  it("requires a mark for a graded result", () => {
    expect(validateMark(null, 20, "graded")).toMatch(/enter a mark/i);
  });

  it("rejects a mark on a non-graded result", () => {
    expect(validateMark(5, 20, "absent")).toMatch(/only a graded/i);
    expect(validateMark(5, 20, "not_graded")).toMatch(/only a graded/i);
  });

  it("rejects a negative mark", () => {
    expect(validateMark(-1, 20, "graded")).toMatch(/negative/i);
  });
});

describe("markPercentage", () => {
  it("returns null rather than zero for a missing mark", () => {
    expect(markPercentage(null, 20)).toBeNull();
  });

  it("rounds to one decimal", () => {
    expect(markPercentage(17, 20)).toBe(85);
    expect(markPercentage(1, 3)).toBe(33.3);
  });
});

describe("findComponentForType", () => {
  it("matches by explicit component key", () => {
    expect(findComponentForType(scheme, "ct1", "assignments")?.key).toBe("assignments");
  });

  it("matches by type when only one component of that type exists", () => {
    expect(findComponentForType(scheme, "ct2")?.key).toBe("ct2");
  });

  it("returns null when a type is ambiguous", () => {
    const ambiguous: AssessmentScheme = assessmentSchemeSchema.parse({
      components: [
        {
          key: "a1",
          type: "assignment",
          label: "Assignment set A",
          weightagePercent: 10,
          defaultMaxMarks: 10,
        },
        {
          key: "a2",
          type: "assignment",
          label: "Assignment set B",
          weightagePercent: 10,
          defaultMaxMarks: 10,
        },
      ],
    });
    expect(findComponentForType(ambiguous, "assignment")).toBeNull();
  });
});
