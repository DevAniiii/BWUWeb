import { describe, expect, it, vi } from "vitest";

import { assessmentSchemeSchema, type AssessmentScheme } from "@ams/contracts";

import type { Deps } from "../module-deps.js";
import { resolveEffectiveSchemeForOffering } from "./courses.service.js";

/**
 * Unit tests for the assessment-scheme precedence rule.
 *
 * Precedence is the part of the courses service that must never be wrong: it
 * decides how every internal mark on an offering is aggregated. Testing it through
 * a database would assert the query rather than the rule, so the rule is extracted
 * into a pure function (`resolveEffectiveSchemeForOffering`) that takes its settings
 * dependency as an argument and the tests drive it with a stub.
 */

const OFFERING_ID = "aaaaaaaaaaaaaaaaaaaaaaaa";
const PROGRAMME_ID = "bbbbbbbbbbbbbbbbbbbbbbbb";

const OVERRIDE: AssessmentScheme = assessmentSchemeSchema.parse({
  components: [
    {
      key: "ct1",
      type: "ct1",
      label: "Class Test 1",
      weightagePercent: 40,
      defaultMaxMarks: 50,
      requiredCount: 2,
      bestOfCount: 1,
      missingTreatment: "exclude",
      requireComplete: true,
    },
  ],
  rounding: "floor",
  roundingPrecision: 1,
  requireAllComponentsPublished: true,
});

const INSTITUTION: AssessmentScheme = assessmentSchemeSchema.parse({
  components: [
    { key: "ct2", type: "ct2", label: "Class Test 2", weightagePercent: 20, defaultMaxMarks: 25 },
  ],
});

function stubDeps() {
  const resolveAssessmentScheme = vi.fn(async () => ({
    scheme: INSTITUTION,
    source: "institution" as const,
    schemeId: null,
    schemeName: "Institution default",
  }));
  return {
    resolveAssessmentScheme,
    deps: { settings: { resolveAssessmentScheme } } as unknown as Pick<Deps, "settings">,
  };
}

describe("resolveEffectiveSchemeForOffering", () => {
  it("prefers the offering override and never consults settings", async () => {
    const { deps, resolveAssessmentScheme } = stubDeps();

    const result = await resolveEffectiveSchemeForOffering(deps, {
      _id: OFFERING_ID,
      programmeId: PROGRAMME_ID,
      assessmentSchemeOverride: OVERRIDE,
    });

    expect(result.source).toBe("course_offering");
    expect(result.scheme).toEqual(OVERRIDE);
    expect(result.schemeId).toBe(OFFERING_ID);
    expect(resolveAssessmentScheme).not.toHaveBeenCalled();
  });

  it("does not merge the override with the institution scheme", async () => {
    const { deps } = stubDeps();

    const result = await resolveEffectiveSchemeForOffering(deps, {
      _id: OFFERING_ID,
      programmeId: PROGRAMME_ID,
      assessmentSchemeOverride: OVERRIDE,
    });

    // The override is a point-in-time statement of intent: only its own components
    // may contribute, otherwise editing the institution scheme would retroactively
    // reinterpret marks already published under the override.
    expect(result.scheme.components.map((component) => component.key)).toEqual(["ct1"]);
    expect(result.scheme.rounding).toBe("floor");
  });

  it("falls back to the settings cascade with both scope references", async () => {
    const { deps, resolveAssessmentScheme } = stubDeps();

    const result = await resolveEffectiveSchemeForOffering(deps, {
      _id: OFFERING_ID,
      programmeId: PROGRAMME_ID,
      assessmentSchemeOverride: null,
    });

    expect(resolveAssessmentScheme).toHaveBeenCalledTimes(1);
    expect(resolveAssessmentScheme).toHaveBeenCalledWith({
      courseOfferingId: OFFERING_ID,
      programmeId: PROGRAMME_ID,
    });
    expect(result.scheme).toEqual(INSTITUTION);
    expect(result.source).toBe("institution");
  });

  it("treats an undefined override as no override", async () => {
    const { deps, resolveAssessmentScheme } = stubDeps();

    const result = await resolveEffectiveSchemeForOffering(deps, {
      _id: OFFERING_ID,
      programmeId: PROGRAMME_ID,
    });

    expect(resolveAssessmentScheme).toHaveBeenCalledTimes(1);
    expect(result.source).toBe("institution");
  });

  it("propagates a programme-scoped resolution unchanged", async () => {
    const programmeScheme = assessmentSchemeSchema.parse({
      components: [
        { key: "assignments", type: "assignment", label: "Assignments", weightagePercent: 30, defaultMaxMarks: 10 },
      ],
    });
    const resolveAssessmentScheme = vi.fn(async () => ({
      scheme: programmeScheme,
      source: "programme" as const,
      schemeId: "cccccccccccccccccccccccc",
      schemeName: "B.Tech CSE policy",
    }));
    const deps = { settings: { resolveAssessmentScheme } } as unknown as Pick<Deps, "settings">;

    const result = await resolveEffectiveSchemeForOffering(deps, {
      _id: OFFERING_ID,
      programmeId: PROGRAMME_ID,
      assessmentSchemeOverride: null,
    });

    expect(result.source).toBe("programme");
    expect(result.scheme).toEqual(programmeScheme);
    expect(result.schemeId).toBe("cccccccccccccccccccccccc");
  });
});
