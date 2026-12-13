import type {
  AssessmentComponent,
  AssessmentScheme,
  AssessmentType,
  InternalTotal,
  ResultStatus,
} from "@ams/contracts";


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
  readonly assessmentIds: readonly string[];
  readonly requiredCount: number;
  readonly countedCount: number;
  readonly gradedCount: number;
  readonly missingCount: number;
  readonly pendingCount: number;
  readonly achieved: number | null;
  readonly maximum: number;
  readonly achievedPercent: number | null;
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

export function markPercentage(marks: number | null, maxMarks: number): number | null {
  if (marks === null || maxMarks <= 0) return null;
  return Math.round((marks / maxMarks) * 1000) / 10;
}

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
