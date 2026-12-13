import type {
  AssessmentComponent,
  AssessmentScheme,
  AssessmentType,
  InternalTotal,
  ResultStatus,
} from "@ams/contracts";

/**
 * Internal-assessment aggregation.
 *
 * No two universities compute internal marks the same way. Some take the best two
 * of three assignments; some drop the worst class test; some treat a missed
 * assignment as zero and some exclude it and flag the component as incomplete.
 * Rather than choose one behaviour, the arithmetic is driven entirely by the
 * `AssessmentScheme` stored against the course offering. This module is the single
 * implementation of that arithmetic — the API, the worker's reporting and the
 * student portal all call it, so a total can never differ between screens.
 *
 * ## The rule that must not be broken: unknown is not zero
 *
 * Three kinds of "no mark" exist and they are not interchangeable:
 *
 * | Status          | Meaning                                  | Scored as zero?                     |
 * |-----------------|------------------------------------------|-------------------------------------|
 * | `not_graded`    | Not assessed yet — genuinely unknown     | **Never.** Excluded, marks incomplete |
 * | `absent`        | The institution decided: did not sit it  | Only when the component says so     |
 * | `not_submitted` | The institution decided: did not hand in | Only when the component says so     |
 *
 * Excluding `not_graded` from the denominator means a provisional total can only
 * ever be an upper bound, and any component containing an unknown is reported as
 * incomplete so the UI labels the figure provisional instead of presenting it as
 * final. Scoring `not_graded` as zero would quietly tell a student they had failed
 * work that has not been looked at.
 */

/** One assessment outcome as fed into the aggregation. */
export interface AssessmentResultInput {
  readonly assessmentId: string;
  readonly componentKey: string | null;
  readonly type: AssessmentType;
  readonly title: string;
  readonly sequence: number;
  readonly maxMarks: number;
  readonly status: ResultStatus;
  readonly marks: number | null;
  readonly isPublished: boolean;
  readonly assessmentDate?: string | null;
}

export interface ComponentOutcome {
  readonly componentKey: string;
  readonly label: string;
  readonly type: AssessmentType;
  readonly weightagePercent: number;
  /** Assessments considered for this component, after any publication filter. */
  readonly assessmentIds: readonly string[];
  readonly requiredCount: number;
  /** Assessments that actually contributed to the numerator. */
  readonly countedCount: number;
  readonly gradedCount: number;
  /** Outcomes recorded without a mark (absent / not submitted). */
  readonly missingCount: number;
  /** Assessments still awaiting a decision. */
  readonly pendingCount: number;
  /** Marks earned, on the component's own weightage scale. */
  readonly achieved: number | null;
  /** The component's full weightage, i.e. the maximum achievable contribution. */
  readonly maximum: number;
  readonly achievedPercent: number | null;
  /** True only when no further information can change this component's value. */
  readonly isComplete: boolean;
  readonly notes: readonly string[];
}

export interface AggregationOutcome {
  readonly components: readonly ComponentOutcome[];
  readonly internalTotal: InternalTotal;
}

function roundTo(value: number, precision: number, mode: AssessmentScheme["rounding"]): number {
  if (mode === "none") return value;
  const factor = 10 ** precision;
  const scaled = value * factor;
  const rounded = mode === "floor" ? Math.floor(scaled + 1e-9) : Math.round(scaled + 1e-9);
  return rounded / factor;
}

/** A `graded` result always carries a mark; anything else never does. */
function isScored(result: AssessmentResultInput): boolean {
  return result.status === "graded" && result.marks !== null;
}

function isPending(result: AssessmentResultInput): boolean {
  return result.status === "not_graded";
}

function isDecidedAbsence(result: AssessmentResultInput): boolean {
  return result.status === "absent" || result.status === "not_submitted";
}

function scoreRatio(result: AssessmentResultInput): number {
  if (result.marks === null || result.maxMarks <= 0) return 0;
  return result.marks / result.maxMarks;
}

interface Selection {
  readonly counted: AssessmentResultInput[];
  readonly mustCountDecided: AssessmentResultInput[];
  readonly mustCountPending: AssessmentResultInput[];
}

/**
 * Selects the assessments of one component that participate in the total.
 *
 * `bestOfCount` is applied on the *ratio* rather than the raw mark, so a component
 * whose assessments have different maximum marks still drops the genuinely
 * weakest performances.
 *
 * Allowance is consumed by decided absences before pending work. That ordering is
 * deliberate: under a "best two of three" rule a student may legitimately skip an
 * assignment, so an absence should be the one discarded. A pending assessment is
 * only discarded once no absence remains to absorb the allowance, and while it
 * remains in the selection the component stays incomplete.
 */
function selectCounted(
  component: AssessmentComponent,
  candidates: readonly AssessmentResultInput[],
): Selection {
  const graded = candidates.filter(isScored);
  const pending = candidates.filter(isPending);
  const decided = candidates.filter(isDecidedAbsence);

  if (component.bestOfCount === null) {
    return { counted: graded, mustCountDecided: decided, mustCountPending: pending };
  }

  const ordered = [...graded].sort((a, b) => scoreRatio(b) - scoreRatio(a));
  const counted = ordered.slice(0, component.bestOfCount);

  let allowance = Math.max(0, candidates.length - component.bestOfCount);
  const droppedDecided = Math.min(allowance, decided.length);
  allowance -= droppedDecided;
  const droppedPending = Math.min(allowance, pending.length);

  return {
    counted,
    mustCountDecided: decided.slice(droppedDecided),
    mustCountPending: pending.slice(droppedPending),
  };
}

function assessComponent(
  component: AssessmentComponent,
  allResults: readonly AssessmentResultInput[],
  includeUnpublished: boolean,
): ComponentOutcome {
  // Match by component key first. Results recorded before a scheme was configured
  // carry no key, so fall back to matching on assessment type.
  const byKey = allResults.filter((result) => result.componentKey === component.key);
  const candidates = (
    byKey.length > 0
      ? byKey
      : allResults.filter((r) => r.componentKey === null && r.type === component.type)
  ).filter((result) => includeUnpublished || result.isPublished);

  const { counted, mustCountDecided, mustCountPending } = selectCounted(component, candidates);
  const notes: string[] = [];

  const numerator = counted.reduce((sum, result) => sum + (result.marks ?? 0), 0);
  const scoredMaximum = counted.reduce((sum, result) => sum + result.maxMarks, 0);
  // `not_graded` entries never enter the denominator, whatever the treatment says.
  const penaltyMaximum =
    component.missingTreatment === "zero"
      ? mustCountDecided.reduce((sum, result) => sum + result.maxMarks, 0)
      : 0;
  const denominator = scoredMaximum + penaltyMaximum;

  const achievedPercent = denominator > 0 ? (numerator / denominator) * 100 : null;
  const achieved =
    achievedPercent === null ? null : (achievedPercent / 100) * component.weightagePercent;

  const allGraded = candidates.filter(isScored);
  const gradedCount = allGraded.length;
  const missingCount = candidates.filter(isDecidedAbsence).length;
  const pendingCount = candidates.filter(isPending).length;

  const enoughAssessments = candidates.length >= component.requiredCount;
  const isComplete =
    enoughAssessments &&
    mustCountPending.length === 0 &&
    (component.missingTreatment === "zero" || mustCountDecided.length === 0);

  if (!enoughAssessments) {
    notes.push(
      `${candidates.length} of ${component.requiredCount} recorded`,
    );
  }
  if (mustCountPending.length > 0) {
    notes.push(
      mustCountPending.length === 1
        ? "1 not yet graded — total is provisional"
        : `${mustCountPending.length} not yet graded — total is provisional`,
    );
  }
  if (mustCountDecided.length > 0) {
    notes.push(
      component.missingTreatment === "zero"
        ? `${mustCountDecided.length} counted as zero (absent or not submitted)`
        : `${mustCountDecided.length} excluded as absent or not submitted`,
    );
  }
  if (component.bestOfCount !== null && allGraded.length > component.bestOfCount) {
    notes.push(`Best ${component.bestOfCount} of ${allGraded.length} counted`);
  }

  return {
    componentKey: component.key,
    label: component.label,
    type: component.type,
    weightagePercent: component.weightagePercent,
    assessmentIds: candidates.map((result) => result.assessmentId),
    requiredCount: component.requiredCount,
    countedCount: counted.length,
    gradedCount,
    missingCount,
    pendingCount,
    achieved,
    maximum: component.weightagePercent,
    achievedPercent,
    isComplete,
    notes,
  };
}

/**
 * Aggregates a student's results into component outcomes and an internal total.
 *
 * @param includeUnpublished Faculty views pass `true` so a draft grid still shows
 *   a running total. Student views must leave it `false`; the API additionally
 *   re-checks publication downstream, because a cache populated before a
 *   publication was withdrawn must not be able to leak a mark.
 */
export function aggregateInternalTotal(params: {
  scheme: AssessmentScheme;
  results: readonly AssessmentResultInput[];
  includeUnpublished?: boolean;
}): AggregationOutcome {
  const { scheme, results, includeUnpublished = false } = params;

  const components = scheme.components.map((component) =>
    assessComponent(component, results, includeUnpublished),
  );

  const maximum = components.reduce((sum, component) => sum + component.maximum, 0);
  const rawAchieved = components.reduce((sum, component) => sum + (component.achieved ?? 0), 0);
  const roundedAchieved = roundTo(rawAchieved, scheme.roundingPrecision, scheme.rounding);
  // With nothing recorded there is no total to show. Reporting 0 / 50 would read
  // as "you scored nothing", when the truth is "nothing has been assessed yet".
  const hasAnyResult = results.length > 0;
  const achieved = hasAnyResult ? roundedAchieved : null;

  const notes: string[] = [];
  const incomplete = components.filter((component) => !component.isComplete);
  if (incomplete.length > 0) {
    notes.push(`Provisional: ${incomplete.map((c) => c.label).join(", ")} not fully recorded`);
  }

  const componentsPublished = components.filter((component) => {
    const relevant = results.filter(
      (result) =>
        result.componentKey === component.componentKey ||
        (result.componentKey === null && result.type === component.type),
    );
    return relevant.length > 0 && relevant.every((result) => result.isPublished);
  }).length;

  const isComplete =
    components.every((component) => component.isComplete) &&
    (!scheme.requireAllComponentsPublished || componentsPublished === components.length);

  if (scheme.requireAllComponentsPublished && componentsPublished < components.length) {
    notes.push("Only published components contribute to this total");
  }

  const percentage = maximum > 0 && achieved !== null ? (achieved / maximum) * 100 : null;

  return {
    components,
    internalTotal: {
      achieved,
      maximum,
      percentage: percentage === null ? null : roundTo(percentage, 2, "half_up"),
      isComplete,
      componentsPublished,
      componentsTotal: components.length,
      rounding: scheme.rounding,
      notes,
    },
  };
}

/**
 * Validates a mark against its assessment maximum.
 *
 * Called from the request validator *and* from the persistence layer. A single
 * mark exceeding the maximum is a data-integrity defect that would silently
 * inflate a total, so the rule is enforced at both ends rather than only where it
 * is convenient.
 */
export function validateMark(
  marks: number | null,
  maxMarks: number,
  status: ResultStatus,
): string | null {
  if (status === "graded") {
    if (marks === null || Number.isNaN(marks)) return "Enter a mark, or record why there is none";
    if (marks < 0) return "A mark cannot be negative";
    if (marks > maxMarks) return `The maximum for this assessment is ${maxMarks}`;
    return null;
  }
  if (marks !== null) return "Only a graded result can carry a mark";
  return null;
}

/** Percentage of the maximum for a single mark, rounded to one decimal. */
export function markPercentage(marks: number | null, maxMarks: number): number | null {
  if (marks === null || maxMarks <= 0) return null;
  return Math.round((marks / maxMarks) * 1000) / 10;
}

/**
 * Finds the component definition that matches an assessment, so a newly created
 * assessment inherits the institution's configured maximum and weightage instead
 * of a value typed by hand.
 */
export function findComponentForType(
  scheme: AssessmentScheme,
  type: AssessmentType,
  componentKey?: string | null,
): AssessmentComponent | null {
  if (componentKey) {
    return scheme.components.find((component) => component.key === componentKey) ?? null;
  }
  const matches = scheme.components.filter((component) => component.type === type);
  return matches.length === 1 ? (matches[0] ?? null) : null;
}
