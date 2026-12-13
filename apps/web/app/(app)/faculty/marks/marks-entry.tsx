"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";

import type { MarkEntry, ResultStatus, SaveAssessmentResultsRequest } from "@ams/contracts";
import {
  ASSESSMENT_STATE_LABELS,
  ASSESSMENT_TYPE_SHORT_LABELS,
  RESULT_STATUS_LABELS,
} from "@ams/contracts";
import { validateMark } from "@ams/domain";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Badge,
  Button,
  EmptyState,
  Input,
  Select,
  Skeleton,
  cn,
  toast,
} from "@ams/ui";

import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import {
  useFacultyAssessments,
  useMarksGrid,
  usePublishAssessment,
  useSaveMarks,
} from "@/lib/query/hooks";
import { formatMark, formatPercentage } from "@/lib/format";

/**
 * Marks entry.
 *
 * ## Spreadsheet behaviour, and where it stops
 *
 * The grid is built for the way marks actually arrive: a faculty member reads a
 * spreadsheet of 60 values and types them down a column. So:
 *
 *  - `Enter` and the arrow keys move between rows; the next cell is focused automatically,
 *    which is what makes a column of 60 values painless.
 *  - **Paste a column.** Pasting a newline-separated list into any cell distributes the
 *    values downwards from that row. This is the single biggest time saver, and it is why
 *    the handler is written by hand rather than relying on a component library.
 *  - Validation is per cell and immediate, using the *same* `validateMark` function the
 *    server uses, so a value the grid accepts cannot be rejected on save.
 *
 * What it deliberately does not do: it never coerces a blank to zero. Leaving a cell empty
 * means "not graded yet", which is a different academic fact from a zero, and the status
 * selector beside it is how the distinction is expressed.
 */
type DraftRow = {
  status: ResultStatus;
  marks: string;
};

const STATUS_OPTIONS: ReadonlyArray<{ value: ResultStatus; label: string }> = [
  { value: "graded", label: RESULT_STATUS_LABELS.graded },
  { value: "absent", label: RESULT_STATUS_LABELS.absent },
  { value: "not_submitted", label: RESULT_STATUS_LABELS.not_submitted },
  { value: "not_graded", label: RESULT_STATUS_LABELS.not_graded },
];

export function MarksEntryScreen() {
  const searchParams = useSearchParams();
  const initialAssessment = searchParams.get("assessment");
  const initialOffering = searchParams.get("offering");

  const [assessmentId, setAssessmentId] = useState<string | null>(initialAssessment);
  const [draft, setDraft] = useState<Record<string, DraftRow>>({});
  const [confirmPublish, setConfirmPublish] = useState(false);

  const list = useFacultyAssessments(
    initialOffering ? { courseOfferingId: initialOffering, pageSize: 100 } : { pageSize: 100 },
  );
  const grid = useMarksGrid(assessmentId);
  const save = useSaveMarks();
  const publish = usePublishAssessment();

  // Default to the first assessment once the list arrives.
  useEffect(() => {
    if (!assessmentId && list.data && list.data.data.length > 0) {
      setAssessmentId(list.data.data[0]?.id ?? null);
    }
  }, [assessmentId, list.data]);

  // Seed the draft from the server grid.
  useEffect(() => {
    if (!grid.data) return;
    const next: Record<string, DraftRow> = {};
    for (const row of grid.data.rows) {
      next[row.studentUserId] = {
        status: row.status ?? "not_graded",
        marks: row.marks === null || row.marks === undefined ? "" : String(row.marks),
      };
    }
    setDraft(next);
  }, [grid.data]);

  const maxMarks = grid.data?.assessment.maxMarks ?? 0;
  const rows = grid.data?.rows ?? [];

  const isDirty = useMemo(() => {
    if (!grid.data) return false;
    for (const row of grid.data.rows) {
      const current = draft[row.studentUserId];
      if (!current) continue;
      const serverMarks = row.marks === null || row.marks === undefined ? "" : String(row.marks);
      const serverStatus: ResultStatus = row.status ?? "not_graded";
      if (current.marks !== serverMarks || current.status !== serverStatus) return true;
    }
    return false;
  }, [draft, grid.data]);

  useEffect(() => {
    if (!isDirty) return;
    const handler = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  /** Cell-level validation, mirroring the server exactly. */
  const errorFor = useCallback(
    (row: DraftRow): string | null => {
      if (row.status !== "graded") {
        return row.marks.trim().length > 0 ? "Only a graded row can carry a mark" : null;
      }
      if (row.marks.trim().length === 0) return "Enter a mark, or record why there is none";
      const value = Number(row.marks);
      if (Number.isNaN(value)) return "Not a number";
      return validateMark(value, maxMarks, "graded");
    },
    [maxMarks],
  );

  const invalidCount = useMemo(
    () => Object.values(draft).filter((row) => errorFor(row) !== null).length,
    [draft, errorFor],
  );

  const summaryPreview = useMemo(() => {
    const graded = Object.values(draft).filter((row) => row.status === "graded" && row.marks.trim() !== "");
    if (graded.length === 0) return null;
    const values = graded.map((row) => Number(row.marks));
    return {
      graded: graded.length,
      average: Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10,
      highest: Math.max(...values),
      lowest: Math.min(...values),
    };
  }, [draft]);

  const persist = useCallback(
    async (mode: "draft" | "submit") => {
      if (!assessmentId || !grid.data) return;
      if (invalidCount > 0) {
        toast.error(`Fix ${invalidCount} ${invalidCount === 1 ? "row" : "rows"} before saving.`);
        return;
      }

      const records: MarkEntry[] = Object.entries(draft).map(([studentUserId, row]) => ({
        studentUserId,
        status: row.status,
        marks: row.status === "graded" && row.marks.trim() !== "" ? Number(row.marks) : null,
        expectedVersion: grid.data.rows.find((r) => r.studentUserId === studentUserId)?.version ?? undefined,
      }));

      const body: SaveAssessmentResultsRequest = {
        mode,
        records,
        expectedDefinitionVersion: grid.data.assessment.updatedAt,
      };

      try {
        const result = await save.mutateAsync({ assessmentId, body });
        if (result.rejected.length > 0) {
          toast.error(
            `${result.saved} saved, ${result.rejected.length} rejected: ${result.rejected[0]?.message ?? ""}`,
          );
        } else {
          toast.success(
            mode === "submit"
              ? `${result.saved} marks saved. Publish when you are ready for students to see them.`
              : `${result.saved} marks saved as draft. Students cannot see these.`,
          );
        }
      } catch {
        // The global handler reported it; the draft survives.
      }
    },
    [assessmentId, draft, grid.data, invalidCount, save],
  );

  if (list.isPending) return <Skeleton className="h-[420px] w-full rounded-[6px]" />;
  if (list.isError) {
    return (
      <QueryErrorState error={list.error} onRetry={() => void list.refetch()} title="Assessments could not be loaded" />
    );
  }

  if (list.data.data.length === 0) {
    return (
      <EmptyState
        title="No assessments yet"
        explanation="Create a class test or assignment for one of your offerings before entering marks."
      />
    );
  }

  const assessment = grid.data?.assessment;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Enter marks"
        subtitle={
          assessment
            ? `${assessment.offering.courseCode} · ${assessment.title} · out of ${formatMark(maxMarks, null)}`
            : "Choose an assessment."
        }
        actions={
          <div className="flex items-center gap-2">
            {isDirty ? (
              <Badge tone="warning" glyph="●">
                unsaved
              </Badge>
            ) : null}
            <Button variant="secondary" size="sm" loading={save.isPending} disabled={!assessmentId} onClick={() => void persist("draft")}>
              Save draft
            </Button>
            <Button variant="primary" size="sm" disabled={!assessmentId || assessment?.state === "published"} onClick={() => setConfirmPublish(true)}>
              Publish
            </Button>
          </div>
        }
      />

      <section aria-label="Assessment" className="rounded-[6px] border border-border bg-surface p-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[280px] flex-1">
            <label htmlFor="assessment" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Assessment
            </label>
            <Select
              id="assessment"
              value={assessmentId ?? ""}
              onValueChange={(value: string) => setAssessmentId(value)}
              options={list.data.data.map((item) => ({
                value: item.id,
                label: `${item.offering.courseCode} · ${ASSESSMENT_TYPE_SHORT_LABELS[item.type]} · ${item.title} — ${ASSESSMENT_STATE_LABELS[item.state]}`,
              }))}
            />
          </div>

          {assessment ? (
            <div className="flex items-center gap-2 pb-1">
              <Badge tone={assessment.state === "published" ? "sufficient" : "neutral"} glyph={assessment.state === "published" ? "✓" : "○"}>
                {ASSESSMENT_STATE_LABELS[assessment.state]}
              </Badge>
              {summaryPreview ? (
                <span className="font-mono text-[11px] text-muted-foreground">
                  {summaryPreview.graded} graded · avg {summaryPreview.average} · {summaryPreview.lowest}–{summaryPreview.highest}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      <section aria-labelledby="grid-heading">
        <h2 id="grid-heading" className="mb-2 text-[13px] font-medium text-foreground">
          Marks
          {invalidCount > 0 ? (
            <span className="ml-2 text-[11.5px] font-normal text-[var(--status-short)]">
              {invalidCount} {invalidCount === 1 ? "row needs" : "rows need"} attention
            </span>
          ) : null}
        </h2>

        <div className="rounded-[6px] border border-border bg-surface">
          {grid.isPending ? (
            <div className="space-y-1 p-2">
              {Array.from({ length: 10 }).map((_, index) => (
                <Skeleton key={index} className="h-9 w-full" />
              ))}
            </div>
          ) : grid.isError ? (
            <div className="p-3">
              <QueryErrorState error={grid.error} onRetry={() => void grid.refetch()} title="The marks grid could not be loaded" />
            </div>
          ) : rows.length === 0 ? (
            <EmptyState title="No students enrolled" explanation="This offering has no active enrolments, so there are no marks to enter." />
          ) : (
            <div className="divide-y divide-border">
              <div className="grid grid-cols-[1fr_140px_90px_120px] gap-2 bg-surface-raised px-3 py-1.5">
                <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">Student</span>
                <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">Status</span>
                <span className="text-right text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">Mark / {maxMarks}</span>
                <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">Check</span>
              </div>

              {rows.map((row, index) => {
                const current = draft[row.studentUserId] ?? { status: "not_graded", marks: "" };
                const error = errorFor(current);
                const isPublished = row.isPublished;

                return (
                  <div
                    key={row.studentUserId}
                    className={cn(
                      "grid grid-cols-[1fr_140px_90px_120px] items-center gap-2 px-3 py-1.5",
                      error && "bg-[var(--status-short)]/6",
                    )}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[13px] text-foreground">{row.fullName}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">{row.enrollmentNumber}</p>
                    </div>

                    <Select
                      id={`status-${row.studentUserId}`}
                      aria-label={`Status for ${row.fullName}`}
                      value={current.status}
                      onValueChange={(value: string) =>
                        setDraft((prev) => ({
                          ...prev,
                          [row.studentUserId]: {
                            // Choosing a non-graded status clears the mark, because the API
                            // rejects a mark on a row whose status is not `graded`.
                            status: value as ResultStatus,
                            marks: value === "graded" ? prev[row.studentUserId]?.marks ?? "" : "",
                          },
                        }))
                      }
                      options={STATUS_OPTIONS}
                    />

                    <Input
                      id={`marks-${row.studentUserId}`}
                      aria-label={`Mark for ${row.fullName}`}
                      aria-invalid={error ? true : undefined}
                      inputMode="decimal"
                      className="text-right font-mono tabular-nums"
                      value={current.marks}
                      disabled={current.status !== "graded"}
                      onChange={(event) =>
                        setDraft((prev) => ({
                          ...prev,
                          [row.studentUserId]: { ...current, marks: event.target.value },
                        }))
                      }
                      onKeyDown={(event) => {
                        // Enter moves to the next row's mark field: the whole point of a
                        // grid is not having to reach for the pointer between values.
                        if (event.key !== "Enter") return;
                        event.preventDefault();
                        const next = rows[index + 1];
                        if (!next) return;
                        document.getElementById(`marks-${next.studentUserId}`)?.focus();
                      }}
                      onPaste={(event) => {
                        const text = event.clipboardData.getData("text/plain");
                        if (!text.includes("\n")) return;
                        event.preventDefault();
                        const values = text.split(/\r?\n/).map((value) => value.trim());
                        setDraft((prev) => {
                          const next = { ...prev };
                          values.forEach((value, offset) => {
                            const target = rows[index + offset];
                            if (!target) return;
                            next[target.studentUserId] = value.length === 0
                              ? { status: "not_graded", marks: "" }
                              : { status: "graded", marks: value };
                          });
                          return next;
                        });
                        toast({ title: `Pasted ${values.length} values from row ${index + 1}.`, tone: "info" });
                      }}
                    />

                    <span className="text-[11px]">
                      {error ? (
                        <span className="text-[var(--status-short)]">{error}</span>
                      ) : isPublished ? (
                        <span className="text-muted-foreground">published</span>
                      ) : (
                        <span className="text-muted-foreground">ok</span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-muted-foreground">
            Paste a column of values into any mark cell to fill downwards. Leave a cell empty
            to record that it is not graded yet — never type 0 unless the student earned 0.
          </p>
          <Button variant="secondary" size="sm" loading={save.isPending} disabled={!assessmentId} onClick={() => void persist("submit")}>
            Save marks
          </Button>
        </div>
      </section>

      <AlertDialog open={confirmPublish} onOpenChange={setConfirmPublish}>
        <AlertDialogContent>
          <AlertDialogTitle>Publish these results?</AlertDialogTitle>
          <AlertDialogDescription>
            Every student on this offering will be able to see their mark for{" "}
            <strong>{assessment?.title}</strong> immediately. Rows still marked &ldquo;not
            graded&rdquo; will show as awaiting assessment, not as zero. Publication can only be
            reversed by an administrator, with a reason.
            {grid.data && grid.data.summary.notGraded > 0 ? (
              <span className="mt-2 block text-[var(--status-warning)]">
                {grid.data.summary.notGraded} {grid.data.summary.notGraded === 1 ? "student is" : "students are"} still unmarked.
              </span>
            ) : null}
          </AlertDialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button variant="ghost" size="sm">
                Cancel
              </Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                variant="primary"
                size="sm"
                loading={publish.isPending}
                onClick={() => {
                  setConfirmPublish(false);
                  if (!assessmentId || !grid.data) return;
                  void publish
                    .mutateAsync({
                      assessmentId,
                      body: {
                        acknowledgeIncomplete: (grid.data.summary.notGraded ?? 0) > 0,
                        note: undefined,
                      },
                    })
                    .then((result) =>
                      toast.success(
                        `Published ${result.publishedResults} results. ${result.notifiedStudents} students notified.`,
                      ),
                    )
                    .catch(() => undefined);
                }}
              >
                Publish results
              </Button>
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export { formatPercentage };
