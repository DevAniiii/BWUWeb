"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

import type { SubjectAttendanceSummary } from "@ams/contracts";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Select,
  Skeleton,
  StandingIndicator,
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
import { useAttendanceHistory, useAttendanceSummary } from "@/lib/query/hooks";
import { formatDate, formatPercentage } from "@/lib/format";

/**
 * The attendance page.
 *
 * ## Why this is two tables and not one
 *
 * A student needs two different answers and they come from two different questions:
 *
 *  - **"Am I safe in each subject?"** — a subject-level summary, one row per offering,
 *    answered by the summary endpoint.
 *  - **"What happened in each class?"** — a session-level history, paginated, answered
 *    by the history endpoint.
 *
 * Merging them into one table would either lose the session detail or produce a row per
 * class with the subject repeated, which is unreadable for a student with eight
 * subjects. So the page is: filters, the subject table (the brief's exact columns), then
 * the history below.
 *
 * ## Four rendering rules
 *
 * 1. A subject with no classes held shows `—` and "No classes held", never `0%`.
 * 2. A **cancelled** class is shown as its own state. It is not an absence — no class
 *    happened — and conflating the two is the most common way an attendance UI lies.
 * 3. Late and excused are shown separately from present, because they are counted
 *    differently by the policy even though they are often lumped together.
 * 4. The recovery figure is only shown when it is actionable.
 */

const ALL_SUBJECTS = "__all__";
const ALL_STATUSES = "__all__";

export default function AttendancePage() {
  const summary = useAttendanceSummary();
  const [subjectFilter, setSubjectFilter] = useState<string>(ALL_SUBJECTS);
  const [statusFilter, setStatusFilter] = useState<string>(ALL_STATUSES);
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");
  const [page, setPage] = useState(1);

  /**
   * The history query is keyed on every filter so a change refetches exactly once, and
   * server-side pagination means the browser never holds a list it did not ask for.
   */
  const history = useAttendanceHistory({
    page,
    pageSize: 25,
    courseOfferingId: subjectFilter === ALL_SUBJECTS ? undefined : subjectFilter,
    status: statusFilter === ALL_STATUSES ? undefined : (statusFilter as never),
    from: fromDate || undefined,
    to: toDate || undefined,
    includeCancelled: true,
    sortDir: "desc",
  });

  const subjects = summary.data?.subjects ?? [];
  const policy = summary.data?.policy;

  const filteredSubjects = useMemo(
    () => (subjectFilter === ALL_SUBJECTS ? subjects : subjects.filter((s) => s.offering.id === subjectFilter)),
    [subjects, subjectFilter],
  );

  if (summary.isPending) return <AttendanceSkeleton />;
  if (summary.isError) {
    return (
      <QueryErrorState
        error={summary.error}
        onRetry={() => void summary.refetch()}
        title="Attendance could not be loaded"
      />
    );
  }

  const data = summary.data;
  const hasFilters = subjectFilter !== ALL_SUBJECTS || statusFilter !== ALL_STATUSES || Boolean(fromDate) || Boolean(toDate);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance"
        subtitle={
          policy
            ? `Requirement: ${formatPercentage(policy.minimumAttendancePercentage)} of conducted classes.`
            : "Attendance for the current term."
        }
        meta={
          data.overall ? (
            <span>
              {data.overall.attended} attended of {data.overall.conducted} conducted ·{" "}
              {formatPercentage(data.overall.percentage)} overall
            </span>
          ) : null
        }
      />

      {/* ————————————————————————————— filters ————————————————————————————— */}
      <section aria-label="Filters" className="rounded-[6px] border border-border bg-surface p-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[200px] flex-1">
            <label htmlFor="subject-filter" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Subject
            </label>
            <Select
              id="subject-filter"
              aria-label="Filter by subject"
              value={subjectFilter}
              onValueChange={(value: string) => {
                setSubjectFilter(value);
                setPage(1);
              }}
              options={[
                { value: ALL_SUBJECTS, label: "All subjects" },
                ...subjects.map((subject) => ({
                  value: subject.offering.id,
                  label: `${subject.offering.courseCode} — ${subject.offering.courseTitle}`,
                })),
              ]}
            />
          </div>

          <div className="min-w-[140px]">
            <label htmlFor="status-filter" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Status
            </label>
            <Select
              id="status-filter"
              aria-label="Filter by attendance status"
              value={statusFilter}
              onValueChange={(value: string) => {
                setStatusFilter(value);
                setPage(1);
              }}
              options={[
                { value: ALL_STATUSES, label: "All statuses" },
                { value: "present", label: "Present" },
                { value: "absent", label: "Absent" },
                { value: "late", label: "Late" },
                { value: "excused", label: "Excused" },
              ]}
            />
          </div>

          <div>
            <label htmlFor="from-date" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              From
            </label>
            <Input
              id="from-date"
              type="date"
              value={fromDate}
              max={toDate || undefined}
              onChange={(event) => {
                setFromDate(event.target.value);
                setPage(1);
              }}
            />
          </div>

          <div>
            <label htmlFor="to-date" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              To
            </label>
            <Input
              id="to-date"
              type="date"
              value={toDate}
              min={fromDate || undefined}
              onChange={(event) => {
                setToDate(event.target.value);
                setPage(1);
              }}
            />
          </div>

          {hasFilters ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSubjectFilter(ALL_SUBJECTS);
                setStatusFilter(ALL_STATUSES);
                setFromDate("");
                setToDate("");
                setPage(1);
              }}
            >
              Clear filters
            </Button>
          ) : null}
        </div>
      </section>

      {/* ————————————————————————————— subject summary ————————————————————————————— */}
      <section aria-labelledby="subject-attendance-heading">
        <div className="mb-2 flex items-baseline justify-between">
          <h2 id="subject-attendance-heading" className="text-[13px] font-medium text-foreground">
            By subject
          </h2>
          <p className="text-[11px] text-muted-foreground">
            Requirement {formatPercentage(policy?.minimumAttendancePercentage ?? 0)}
          </p>
        </div>

        <div className="rounded-[6px] border border-border bg-surface">
          {filteredSubjects.length === 0 ? (
            <EmptyState
              title="No subjects match these filters"
              explanation="Adjust the filters above, or clear them to see every subject."
            />
          ) : (
            <Table density="compact">
              <TableCaption className="sr-only">
                Conducted, attended and standing for each subject
              </TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Subject</TableHead>
                  <TableHead numeric>Conducted</TableHead>
                  <TableHead numeric>Present</TableHead>
                  <TableHead numeric>Absent</TableHead>
                  <TableHead numeric>Attendance</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Recovery</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredSubjects.map((subject) => (
                  <SubjectRow key={subject.offering.id} subject={subject} />
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </section>

      {/* ————————————————————————————— session history ————————————————————————————— */}
      <section aria-labelledby="history-heading">
        <div className="mb-2 flex items-baseline justify-between">
          <h2 id="history-heading" className="text-[13px] font-medium text-foreground">
            Class history
          </h2>
          {history.data ? (
            <p className="text-[11px] text-muted-foreground">{history.data.pagination.total} sessions</p>
          ) : null}
        </div>

        <div className="rounded-[6px] border border-border bg-surface">
          {history.isPending ? (
            <div className="space-y-1.5 p-3">
              {Array.from({ length: 6 }).map((_, index) => (
                <Skeleton key={index} className="h-8 w-full" />
              ))}
            </div>
          ) : history.isError ? (
            <div className="p-4">
              <QueryErrorState
                error={history.error}
                onRetry={() => void history.refetch()}
                title="Class history could not be loaded"
              />
            </div>
          ) : history.data.data.length === 0 ? (
            <EmptyState
              title="No classes match these filters"
              explanation="Nothing has been recorded for this subject and date range yet."
            />
          ) : (
            <>
              <Table density="compact">
                <TableCaption className="sr-only">
                  Each class session with its status and topic
                </TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Period</TableHead>
                    <TableHead>Subject</TableHead>
                    <TableHead>Topic</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.data.data.map((entry) => (
                    <TableRow key={entry.id}>
                      <TableCell className="whitespace-nowrap font-mono text-[12px]">
                        {formatDate(entry.date)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-[12px]">
                        {entry.slot}
                        {entry.startTime ? (
                          <span className="ml-1 text-muted-foreground">{entry.startTime}</span>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <span className="font-mono text-[12px] text-muted-foreground">
                          {entry.offering.courseCode}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-[28ch] truncate text-muted-foreground">
                        {entry.topic ?? "—"}
                      </TableCell>
                      <TableCell>
                        {entry.sessionStatus === "cancelled" ? (
                          // A cancelled class is not an absence: no class took place. It is
                          // rendered as its own state, with a glyph, so it is never read as
                          // "you missed this".
                          <Badge tone="neutral" glyph="–">
                            Cancelled
                          </Badge>
                        ) : entry.status ? (
                          <AttendanceStatusChip status={entry.status} />
                        ) : (
                          <span className="text-muted-foreground">Not marked</span>
                        )}
                        {entry.corrected ? (
                          <span className="ml-1.5 text-[10.5px] text-muted-foreground" title={entry.correctionReason ?? undefined}>
                            corrected
                          </span>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              <div className="flex items-center justify-between border-t border-border px-3 py-2">
                <p className="text-[11px] text-muted-foreground">
                  Showing {(history.data.pagination.page - 1) * history.data.pagination.pageSize + 1}–
                  {Math.min(
                    history.data.pagination.page * history.data.pagination.pageSize,
                    history.data.pagination.total,
                  )}{" "}
                  of {history.data.pagination.total}
                </p>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!history.data.pagination.hasPreviousPage}
                    onClick={() => setPage((current) => Math.max(1, current - 1))}
                  >
                    Previous
                  </Button>
                  <span className="px-1 font-mono text-[11px] text-muted-foreground">
                    {history.data.pagination.page} / {history.data.pagination.totalPages}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!history.data.pagination.hasNextPage}
                    onClick={() => setPage((current) => current + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

function SubjectRow({ subject }: { readonly subject: SubjectAttendanceSummary }) {
  const noData = subject.counts.conducted === 0;

  return (
    <TableRow>
      <TableCell>
        <Link
          href={`/attendance?offering=${subject.offering.id}`}
          className="focus-ring rounded-[2px] hover:underline"
        >
          <span className="font-mono text-[12px] text-muted-foreground">{subject.offering.courseCode}</span>{" "}
          <span className="text-foreground">{subject.offering.courseTitle}</span>
        </Link>
        {subject.counts.cancelled > 0 ? (
          <span className="mt-0.5 block text-[11px] text-muted-foreground">
            {subject.counts.cancelled} cancelled
          </span>
        ) : null}
      </TableCell>
      <TableCell numeric>{noData ? "—" : subject.counts.conducted}</TableCell>
      <TableCell numeric>{noData ? "—" : subject.counts.present}</TableCell>
      <TableCell numeric>{noData ? "—" : subject.counts.absent}</TableCell>
      <TableCell numeric>
        <span
          className={cn(
            subject.standing === "short" && "text-[var(--status-short)]",
            subject.standing === "warning" && "text-[var(--status-warning)]",
          )}
        >
          {formatPercentage(subject.percentage)}
        </span>
      </TableCell>
      <TableCell>
        <StandingIndicator standing={subject.standing} />
      </TableCell>
      <TableCell className="whitespace-nowrap text-[12px]">
        {noData ? (
          <span className="text-muted-foreground">No classes held</span>
        ) : subject.standing === "short" ? (
          subject.recovery.classesNeededToRecover === null ? (
            <span className="text-muted-foreground">Not reachable</span>
          ) : (
            <span>
              {subject.recovery.classesNeededToRecover}{" "}
              <span className="text-muted-foreground">to recover</span>
            </span>
          )
        ) : (
          <span className="text-muted-foreground">
            {subject.recovery.classesCanStillMiss === null
              ? "—"
              : `${subject.recovery.classesCanStillMiss} can be missed`}
          </span>
        )}
      </TableCell>
    </TableRow>
  );
}

/** Status as glyph + label + tint, so colour is never the only signal. */
function AttendanceStatusChip({ status }: { readonly status: "present" | "absent" | "late" | "excused" }) {
  const map = {
    present: { label: "Present", glyph: "✓", tone: "sufficient" as const },
    absent: { label: "Absent", glyph: "✕", tone: "short" as const },
    late: { label: "Late", glyph: "◷", tone: "warning" as const },
    excused: { label: "Excused", glyph: "◻", tone: "neutral" as const },
  };
  const entry = map[status];
  return (
    <Badge tone={entry.tone} glyph={entry.glyph}>
      {entry.label}
    </Badge>
  );
}

function AttendanceSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <span className="sr-only">Loading attendance</span>
      <Skeleton className="h-6 w-40" />
      <Skeleton className="h-16 w-full rounded-[6px]" />
      <Skeleton className="h-[260px] w-full rounded-[6px]" />
    </div>
  );
}