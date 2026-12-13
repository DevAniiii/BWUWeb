import { type z } from "zod";

import {
  type AssessmentDefinitionDto,
  type AssessmentResultDto,
  type AssessmentResultsSummary,
  type AssessmentRevisionDto,
  type AssessmentScheme,
  type AssessmentState,
  type AssessmentType,
  type InternalTotal,
  type MarksGrid,
  type MarksGridRow,
  type ResultStatus,
  type StudentAssessmentsResponse,
  type StudentComponentView,
  type StudentOfferingAssessments,
  type studentAssessmentResultSchema,
} from "@ams/contracts";
import { findComponentForType, markPercentage } from "@ams/domain";

import {
  requireIso,
  toCalendarDate,
  toId,
  toIso,
  toUserRef,
} from "../../infra/serialisation.js";

/**
 * Document → DTO mapping for the assessments module.
 *
 * Two rules are absolute here:
 *
 *  1. **Never spread a document.** Each DTO field is written out explicitly, so a
 *     column added to a schema later cannot leak onto the wire by default, and a
 *     client cannot be handed a Mongoose internal such as `$__` or `_doc`.
 *  2. **`marks` is emitted only for `graded`.** The serialiser re-asserts the
 *     invariant even though the model and the service enforce it: if a document
 *     ever reached the database with a mark on a non-graded row (a hand-edited
 *     record, a migration bug), the API still refuses to tell a student they
 *     scored zero on something that was never marked.
 *
 * The "…Like" parameter interfaces below are structural rather than Mongoose types
 * so the same function accepts a hydrated document, a `.lean()` result or a row
 * projected out of an aggregation.
 */

export type StudentAssessmentResultDto = z.infer<typeof studentAssessmentResultSchema>;
export type RecentStudentAssessmentResult = StudentAssessmentsResponse["recentResults"][number];

/** Display fields of the offering that every assessment response embeds. */
export interface AssessmentOfferingContext {
  readonly id: string;
  readonly courseCode: string;
  readonly courseTitle: string;
  readonly sectionName: string;
  readonly termName: string;
  readonly credits?: number;
}

export interface AssessmentDefinitionLike {
  readonly _id: unknown;
  readonly courseOfferingId: unknown;
  readonly componentKey?: string | null;
  readonly type: AssessmentType;
  readonly title: string;
  readonly sequence: number;
  readonly maxMarks: number;
  readonly weightagePercent?: number | null;
  readonly assessmentDate?: Date | string | null;
  readonly state: AssessmentState;
  readonly instructions?: string | null;
  readonly publishedAt?: Date | string | null;
  readonly publishedByUserId?: unknown;
  readonly createdBy?: unknown;
  readonly createdAt?: Date | string | null;
  readonly updatedAt?: Date | string | null;
}

export interface AssessmentResultLike {
  readonly _id: unknown;
  readonly assessmentId: unknown;
  readonly studentUserId: unknown;
  readonly status: ResultStatus;
  readonly marks?: number | null;
  readonly countsTowardsTotal?: boolean;
  readonly gradedAt?: Date | string | null;
  readonly gradedByUserId?: unknown;
  readonly publishedAt?: Date | string | null;
  readonly revisionCount?: number;
  readonly lastCorrectionReason?: string | null;
  readonly version?: number;
}

export interface AssessmentRevisionLike {
  readonly _id: unknown;
  readonly resultId: unknown;
  readonly studentUserId: unknown;
  readonly previousStatus?: ResultStatus | null;
  readonly previousMarks?: number | null;
  readonly newStatus: ResultStatus;
  readonly newMarks?: number | null;
  readonly reason?: string | null;
  readonly changedByUserId?: unknown;
  readonly wasPublished?: boolean;
  readonly at?: Date | string | null;
}

const RESULT_STATUS_SET = new Set<string>(["graded", "absent", "not_submitted", "not_graded"]);

function asResultStatus(value: string | null | undefined): ResultStatus | null {
  return value !== null && value !== undefined && RESULT_STATUS_SET.has(value)
    ? (value as ResultStatus)
    : null;
}

function asAssessmentState(value: string): AssessmentState {
  return value === "published" || value === "archived" ? value : "draft";
}

function asAssessmentType(value: string): AssessmentType {
  return value === "ct2" || value === "assignment" ? value : "ct1";
}

/**
 * A mark is emitted only for a graded row. The status itself is trusted (the model
 * constrains it), but the mark/status pairing is re-derived here.
 */
function markForStatus(status: ResultStatus | null, marks: number | null | undefined): number | null {
  if (status !== "graded") return null;
  return typeof marks === "number" && Number.isFinite(marks) ? marks : null;
}

function normaliseDate(value: Date | string | null | undefined): string | null {
  return toIso(value);
}

// ————————————————————————————— Definitions —————————————————————————————

export interface DefinitionSerialisationContext {
  readonly offering: AssessmentOfferingContext;
  readonly scheme?: AssessmentScheme | null;
  readonly resultsSummary?: AssessmentResultsSummary | null;
}

/**
 * A definition counts towards the internal total when the offering's scheme has a
 * component that matches it. When no scheme is available the field defaults to
 * `true`, because a null scheme means "not resolved here", not "does not count".
 */
function countsTowardsTotal(
  document: AssessmentDefinitionLike,
  scheme: AssessmentScheme | null | undefined,
): boolean {
  if (!scheme) return true;
  const component = findComponentForType(
    scheme,
    asAssessmentType(document.type),
    document.componentKey ?? null,
  );
  return component !== null && component.weightagePercent > 0;
}

export function toAssessmentDefinitionDto(
  document: AssessmentDefinitionLike,
  context: DefinitionSerialisationContext,
): AssessmentDefinitionDto {
  return {
    id: toId(document._id),
    offering: {
      id: context.offering.id,
      courseCode: context.offering.courseCode,
      courseTitle: context.offering.courseTitle,
      sectionName: context.offering.sectionName,
      termName: context.offering.termName,
    },
    componentKey: document.componentKey ?? null,
    type: asAssessmentType(document.type),
    title: document.title,
    sequence: document.sequence,
    maxMarks: document.maxMarks,
    weightagePercent: document.weightagePercent ?? null,
    assessmentDate: toCalendarDate(document.assessmentDate ?? null),
    state: asAssessmentState(document.state),
    instructions: document.instructions ?? null,
    publishedAt: normaliseDate(document.publishedAt),
    publishedBy: toUserRef(document.publishedByUserId ?? null),
    createdBy: toUserRef(document.createdBy ?? null),
    resultsSummary: context.resultsSummary ?? null,
    countsTowardsInternalTotal: countsTowardsTotal(document, context.scheme),
    createdAt: requireIso(document.createdAt),
    updatedAt: requireIso(document.updatedAt),
  };
}

// ————————————————————————————— Results —————————————————————————————

export interface ResultSerialisationOptions {
  readonly student: { readonly id: string; readonly enrollmentNumber: string; readonly fullName: string };
  /** The assessment maximum, echoed so a client can render "17 / 20". */
  readonly outOf: number;
  /** Populated user document for `gradedByUserId`, when available. */
  readonly gradedBy?: unknown;
}

export function toAssessmentResultDto(
  document: AssessmentResultLike,
  options: ResultSerialisationOptions,
): AssessmentResultDto {
  const status = asResultStatus(document.status) ?? "not_graded";
  const marks = markForStatus(status, document.marks);
  return {
    id: toId(document._id),
    assessmentId: toId(document.assessmentId),
    student: {
      id: options.student.id,
      enrollmentNumber: options.student.enrollmentNumber,
      fullName: options.student.fullName,
    },
    status,
    marks,
    outOf: options.outOf,
    percentage: markPercentage(marks, options.outOf),
    countsTowardsTotal: document.countsTowardsTotal ?? true,
    gradedAt: normaliseDate(document.gradedAt),
    gradedBy: toUserRef(options.gradedBy ?? document.gradedByUserId ?? null),
    publishedAt: normaliseDate(document.publishedAt),
    revisionCount: document.revisionCount ?? 0,
    lastCorrectionReason: document.lastCorrectionReason ?? null,
    version: document.version ?? 0,
  };
}

export interface MarksGridRowInput {
  readonly studentUserId: string;
  readonly enrolmentId: string;
  readonly enrollmentNumber: string;
  readonly fullName: string;
  readonly rollNumber: string | null;
  readonly result: AssessmentResultLike | null;
  /** Whether this row's current value is already visible to the student. */
  readonly isPublished: boolean;
}

export function toMarksGridRow(input: MarksGridRowInput): MarksGridRow {
  const status = input.result ? asResultStatus(input.result.status) : null;
  return {
    studentUserId: input.studentUserId,
    enrolmentId: input.enrolmentId,
    enrollmentNumber: input.enrollmentNumber,
    fullName: input.fullName,
    rollNumber: input.rollNumber,
    resultId: input.result ? toId(input.result._id) : null,
    status,
    marks: markForStatus(status, input.result?.marks),
    version: input.result ? (input.result.version ?? 0) : null,
    isPublished: input.isPublished,
    revisionCount: input.result?.revisionCount ?? 0,
  };
}

export function toMarksGrid(input: {
  readonly assessment: AssessmentDefinitionDto;
  readonly rows: readonly MarksGridRow[];
  readonly summary: AssessmentResultsSummary;
  readonly scheme: AssessmentScheme | null;
  readonly generatedAt: string;
}): MarksGrid {
  return {
    assessment: input.assessment,
    rows: [...input.rows],
    summary: input.summary,
    scheme: input.scheme,
    generatedAt: input.generatedAt,
  };
}

// ————————————————————————————— Student-facing views —————————————————————————————

export interface StudentAssessmentResultInput {
  readonly assessmentId: string;
  readonly componentKey: string | null;
  readonly type: AssessmentType;
  readonly title: string;
  readonly sequence: number;
  readonly maxMarks: number;
  readonly weightagePercent: number | null;
  readonly assessmentDate: string | null;
  readonly status: ResultStatus;
  readonly marks: number | null;
  /** Publication instant of the assessment; required by the DTO. */
  readonly publishedAt: string;
}

export function toStudentAssessmentResult(
  input: StudentAssessmentResultInput,
): StudentAssessmentResultDto {
  const marks = markForStatus(input.status, input.marks);
  return {
    assessmentId: input.assessmentId,
    componentKey: input.componentKey,
    type: input.type,
    title: input.title,
    sequence: input.sequence,
    maxMarks: input.maxMarks,
    weightagePercent: input.weightagePercent,
    assessmentDate: input.assessmentDate,
    status: input.status,
    marks,
    percentage: markPercentage(marks, input.maxMarks),
    publishedAt: input.publishedAt,
  };
}

export function toRecentStudentAssessmentResult(
  input: StudentAssessmentResultInput,
  extras: { readonly offeringId: string; readonly courseCode: string; readonly courseTitle: string },
): RecentStudentAssessmentResult {
  return {
    ...toStudentAssessmentResult(input),
    offeringId: extras.offeringId,
    courseCode: extras.courseCode,
    courseTitle: extras.courseTitle,
  };
}

export function toStudentComponentView(
  outcome: {
    readonly componentKey: string;
    readonly label: string;
    readonly type: AssessmentType;
    readonly weightagePercent: number;
    readonly requiredCount: number;
    readonly countedCount: number;
    readonly achieved: number | null;
    readonly maximum: number;
    readonly achievedPercent: number | null;
    readonly isComplete: boolean;
    readonly notes: readonly string[];
  },
  assessments: readonly StudentAssessmentResultDto[],
): StudentComponentView {
  return {
    componentKey: outcome.componentKey,
    label: outcome.label,
    type: outcome.type,
    weightagePercent: outcome.weightagePercent,
    assessments: [...assessments],
    requiredCount: outcome.requiredCount,
    countedCount: outcome.countedCount,
    achieved: outcome.achieved,
    maximum: outcome.maximum,
    achievedPercent: outcome.achievedPercent,
    isComplete: outcome.isComplete,
    notes: [...outcome.notes],
  };
}

export function toInternalTotal(total: InternalTotal): InternalTotal {
  return {
    achieved: total.achieved,
    maximum: total.maximum,
    percentage: total.percentage,
    isComplete: total.isComplete,
    componentsPublished: total.componentsPublished,
    componentsTotal: total.componentsTotal,
    rounding: total.rounding,
    notes: [...total.notes],
  };
}

export function toStudentOfferingAssessments(input: {
  readonly offering: StudentOfferingAssessments["offering"];
  readonly scheme: AssessmentScheme;
  readonly components: readonly StudentComponentView[];
  readonly internalTotal: InternalTotal | null;
  readonly generatedAt: string;
}): StudentOfferingAssessments {
  return {
    offering: {
      id: input.offering.id,
      courseCode: input.offering.courseCode,
      courseTitle: input.offering.courseTitle,
      credits: input.offering.credits,
      sectionName: input.offering.sectionName,
      termName: input.offering.termName,
      instructors: [...input.offering.instructors],
    },
    scheme: input.scheme,
    components: [...input.components],
    internalTotal: input.internalTotal,
    generatedAt: input.generatedAt,
  };
}

export function toStudentAssessmentsResponse(input: {
  readonly student: { readonly id: string; readonly enrollmentNumber: string; readonly fullName: string };
  readonly term: StudentAssessmentsResponse["term"];
  readonly offerings: readonly StudentOfferingAssessments[];
  readonly recentResults: readonly RecentStudentAssessmentResult[];
  readonly generatedAt: string;
  readonly cached: boolean;
}): StudentAssessmentsResponse {
  return {
    student: {
      id: input.student.id,
      enrollmentNumber: input.student.enrollmentNumber,
      fullName: input.student.fullName,
    },
    term: input.term,
    offerings: [...input.offerings],
    recentResults: [...input.recentResults],
    generatedAt: input.generatedAt,
    cached: input.cached,
  };
}

// ————————————————————————————— Revisions —————————————————————————————

export function toAssessmentRevisionDto(
  document: AssessmentRevisionLike,
  options: {
    readonly student: { readonly id: string; readonly fullName: string };
    readonly changedBy?: unknown;
  },
): AssessmentRevisionDto {
  return {
    id: toId(document._id),
    resultId: toId(document.resultId),
    student: { id: options.student.id, fullName: options.student.fullName },
    previousStatus: asResultStatus(document.previousStatus),
    previousMarks: document.previousMarks ?? null,
    newStatus: asResultStatus(document.newStatus) ?? "not_graded",
    newMarks: document.newMarks ?? null,
    reason: document.reason ?? null,
    changedBy: toUserRef(options.changedBy ?? document.changedByUserId ?? null),
    changedAt: requireIso(document.at),
    wasPublished: document.wasPublished ?? false,
  };
}
