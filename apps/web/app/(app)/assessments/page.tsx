"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

import type {
  InternalTotal,
  StudentAssessmentResult,
  StudentComponentView,
  StudentOfferingAssessments,
} from "@ams/contracts";
import { ASSESSMENT_TYPE_SHORT_LABELS } from "@ams/contracts";
import {
  Badge,
  EmptyState,
  ResultStatusIndicator,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
} from "@ams/ui";

import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { useStudentAssessments } from "@/lib/query/hooks";
import { formatDate, formatMark, formatPercentage } from "@/lib/format";


export default function AssessmentsPage() {
  const assessments = useStudentAssessments();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  if (assessments.isPending) return <AssessmentsSkeleton />;
  if (assessments.isError) {
    return (
      <QueryErrorState
        error={assessments.error}
        onRetry={() => void assessments.refetch()}
        title="Results could not be loaded"
      />
    );
  }

  const data = assessments.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Internal assessments"
        subtitle="Class tests and assignments for the current term. Only published results appear here."
        meta={
          data.offerings.length > 0 ? (
            <span>
              {data.offerings.length} {data.offerings.length === 1 ? "subject" : "subjects"} ·{" "}
              {data.term?.name ?? "current term"}
            </span>
          ) : null
        }
      />

      {data.offerings.length === 0 ? (
        <div className="rounded-[6px] border border-border bg-surface">
          <EmptyState
            title="No assessments published yet"
            explanation="Your faculty members have not published any class test or assignment results for this term. Results appear here once they are published."
          />
        </div>
      ) : (
        <div className="space-y-4">
          {data.offerings.map((offering) => (
            <OfferingPanel
              key={offering.offering.id}
              offering={offering}
              expanded={expanded[offering.offering.id] ?? true}
              onToggle={() =>
                setExpanded((current) => ({
                  ...current,
                  [offering.offering.id]: !(current[offering.offering.id] ?? true),
                }))
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}

function OfferingPanel({
  offering,
  expanded,
  onToggle,
}: {
  readonly offering: StudentOfferingAssessments;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const panelId = `offering-panel-${offering.offering.id}`;

  return (
    <section className="rounded-[6px] border border-border bg-surface">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={panelId}
        className="focus-ring flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span className="flex min-w-0 items-center gap-2">
          {expanded ? (
            <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-medium text-foreground">
              <span className="font-mono text-[12px] text-muted-foreground">
                {offering.offering.courseCode}
              </span>{" "}
              {offering.offering.courseTitle}
            </span>
            <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
              {offering.offering.sectionName}
              {offering.offering.instructors.length > 0
                ? ` · ${offering.offering.instructors.join(", ")}`
                : ""}
            </span>
          </span>
        </span>

        <span className="shrink-0 text-right">
          <span className="block font-mono text-[13px] tabular-nums text-foreground">
            {offering.internalTotal === null
              ? "—"
              : formatMark(offering.internalTotal.achieved, offering.internalTotal.maximum)}
          </span>
          <span className="mt-0.5 block text-[10.5px] text-muted-foreground">
            {offering.internalTotal?.isComplete ? "internal total" : "provisional"}
          </span>
        </span>
      </button>

      {expanded ? (
        <div id={panelId} className="border-t border-border">
          {offering.components.length === 0 ? (
            <p className="px-4 py-3 text-[12.5px] text-muted-foreground">
              No assessments have been set for this subject yet.
            </p>
          ) : (
            <Table density="compact">
              <TableCaption className="sr-only">
                Assessments for {offering.offering.courseCode}, with marks and status
              </TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Assessment</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead numeric>Maximum</TableHead>
                  <TableHead numeric>Mark</TableHead>
                  <TableHead numeric>Percent</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {offering.components.flatMap((component) =>
                  component.assessments.length === 0 ? (
                    <TableRow key={`${component.componentKey}-empty`}>
                      <TableCell>
                        <span className="text-muted-foreground">{component.label}</span>
                      </TableCell>
                      <TableCell className="text-muted-foreground">—</TableCell>
                      <TableCell numeric className="text-muted-foreground">
                        —
                      </TableCell>
                      <TableCell numeric className="text-muted-foreground">
                        —
                      </TableCell>
                      <TableCell numeric className="text-muted-foreground">
                        —
                      </TableCell>
                      <TableCell>
                        <span className="text-[12px] text-muted-foreground">
                          Not yet conducted
                        </span>
                      </TableCell>
                    </TableRow>
                  ) : (
                    component.assessments.map((assessment) => (
                      <AssessmentRow
                        key={assessment.assessmentId}
                        assessment={assessment}
                        weightagePercent={component.weightagePercent}
                      />
                    ))
                  ),
                )}
              </TableBody>
            </Table>
          )}

          <div className="border-t border-border px-4 py-3">
            <h4 className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
              Component contribution
            </h4>
            <dl className="mt-2 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
              {offering.components.map((component) => (
                <ComponentContribution key={component.componentKey} component={component} />
              ))}
            </dl>
          </div>

          {offering.internalTotal ? <InternalTotalBlock total={offering.internalTotal} /> : null}
        </div>
      ) : null}
    </section>
  );
}

function ComponentContribution({ component }: { readonly component: StudentComponentView }) {
  const incomplete = !component.isComplete;

  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border/60 pb-1">
      <dt className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
        {component.label}
        <span className="text-[10px]">({component.weightagePercent}%)</span>
        {incomplete ? (
          <Badge tone="neutral" glyph="*">
            provisional
          </Badge>
        ) : null}
      </dt>
      <dd className="shrink-0 font-mono text-[12px] tabular-nums text-foreground">
        {component.achieved === null ? "—" : formatMark(component.achieved, component.maximum)}
      </dd>
    </div>
  );
}

function InternalTotalBlock({ total }: { readonly total: InternalTotal }) {
  return (
    <div className="border-t border-border bg-surface-raised/40 px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="flex items-center gap-2">
          <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Internal total
          </span>
          {!total.isComplete ? (
            <Badge tone="warning" glyph="*">
              provisional
            </Badge>
          ) : null}
        </span>
        <span className="font-mono text-[15px] tabular-nums text-foreground">
          {formatMark(total.achieved, total.maximum)}
          {total.percentage !== null ? (
            <span className="ml-2 text-[11px] text-muted-foreground">
              {formatPercentage(total.percentage)}
            </span>
          ) : null}
        </span>
      </div>

      <p className="mt-1 text-[11px] text-muted-foreground">
        {total.componentsPublished} of {total.componentsTotal} components published
      </p>

      {total.notes.length > 0 ? (
        <ul className="mt-2 space-y-0.5">
          {total.notes.map((note) => (
            <li key={note} className="text-[11.5px] leading-relaxed text-muted-foreground">
              — {note}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function AssessmentRow({
  assessment,
  weightagePercent,
}: {
  readonly assessment: StudentAssessmentResult;
  readonly weightagePercent: number;
}) {
  const isGraded = assessment.status === "graded" && assessment.marks !== null;

  return (
    <TableRow>
      <TableCell>
        <span className="text-foreground">{assessment.title}</span>
        <span className="ml-1.5 text-[10.5px] uppercase tracking-wide text-muted-foreground">
          {ASSESSMENT_TYPE_SHORT_LABELS[assessment.type]}
        </span>
        {weightagePercent > 0 ? (
          <span className="ml-1 text-[10.5px] text-muted-foreground">· {weightagePercent}%</span>
        ) : null}
      </TableCell>
      <TableCell className="whitespace-nowrap text-[12px] text-muted-foreground">
        {assessment.assessmentDate ? formatDate(assessment.assessmentDate) : "—"}
      </TableCell>
      <TableCell numeric className="text-muted-foreground">
        {formatMark(assessment.maxMarks, null)}
      </TableCell>
      <TableCell numeric>
        {isGraded ? (
          <span className="font-medium text-foreground">{formatMark(assessment.marks, null)}</span>
        ) : (
          <span aria-hidden="true" className="text-muted-foreground">
            ·
          </span>
        )}
      </TableCell>
      <TableCell numeric>
        {isGraded ? (
          <span
            className={cn(
              assessment.percentage !== null && assessment.percentage < 40
                ? "text-[var(--status-warning)]"
                : "text-foreground",
            )}
          >
            {formatPercentage(assessment.percentage)}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell>
        <ResultStatusIndicator status={assessment.status} />
      </TableCell>
    </TableRow>
  );
}

function AssessmentsSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <span className="sr-only">Loading your results</span>
      <Skeleton className="h-6 w-56" />
      <Skeleton className="h-3.5 w-96" />
      <Skeleton className="h-[150px] w-full rounded-[6px]" />
      <Skeleton className="h-[150px] w-full rounded-[6px]" />
    </div>
  );
}

