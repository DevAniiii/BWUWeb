"use client";

import Link from "next/link";
import { AlertTriangle } from "lucide-react";

import type { StudentDashboard, StudentDashboardSubject } from "@ams/contracts";
import {
  Badge,
  buttonVariants,
  EmptyState,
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
import { useStudentDashboard } from "@/lib/query/hooks";
import { formatDate, formatMark, formatPercentage } from "@/lib/format";
import { QueryErrorState } from "@/components/states/query-error";

/**
 * The student dashboard.
 *
 * ## What is on it, and what is deliberately not
 *
 * The brief asks for term context, overall attendance, attended and conducted totals,
 * the subjects below the requirement, recently published results, a subject-wise
 * overview and recent announcements. That is the whole page. There is no "welcome back"
 * banner, no streak counter, no progress ring and no decorative chart, because none of
 * them answers a question a student has.
 *
 * ## Three rendering rules that carry the product's integrity
 *
 * 1. **A null percentage is `—`, never `0%`.** `null` means no class has been conducted
 *    yet, which is materially different from having attended none.
 * 2. **A provisional internal total is labelled provisional.** When a component is
 *    incomplete, the figure shown is an upper bound and says so.
 * 3. **The shortage list appears only when there is a shortage**, and it states how many
 *    consecutive classes would restore eligibility. A student who is fine should not see
 *    a red panel, and one who is short should not have to work out the arithmetic.
 */

export default function StudentDashboardPage() {
  const dashboard = useStudentDashboard();

  if (dashboard.isPending) return <DashboardSkeleton />;
  if (dashboard.isError) {
    return (
      <QueryErrorState
        error={dashboard.error}
        onRetry={() => void dashboard.refetch()}
        title="The dashboard could not be loaded"
      />
    );
  }

  const data = dashboard.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title={data.student.fullName}
        subtitle={
          <span className="font-mono text-[12px]">{data.student.enrollmentNumber}</span>
        }
        meta={<ContextLine data={data} />}
        actions={
          <Link href="/attendance" className={buttonVariants({ variant: "secondary", size: "sm" })}>
            Attendance detail
          </Link>
        }
      />

      <AttendanceSummary data={data} />

      {data.shortfallSubjects.length > 0 ? <ShortfallPanel data={data} /> : null}

      <SubjectsTable subjects={data.subjects} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,340px)]">
        <RecentResults data={data} />
        <AnnouncementsFeed data={data} />
      </div>
    </div>
  );
}

function ContextLine({ data }: { readonly data: StudentDashboard }) {
  const parts = [
    data.context.programme?.name,
    data.context.section?.name,
    data.context.term?.name,
  ].filter((part): part is string => typeof part === "string" && part.length > 0);

  return <span>{parts.join(" · ")}</span>;
}

/**
 * The overall figure.
 *
 * Rendered as a large monospace number with attended/conducted beneath it, rather than
 * as a card with an icon. The number is the point; the arithmetic behind it is the
 * context that makes it trustworthy.
 */
function AttendanceSummary({ data }: { readonly data: StudentDashboard }) {
  const attendance = data.attendance;

  if (!attendance) {
    return (
      <section className="rounded-[6px] border border-border bg-surface px-4 py-4">
        <EmptyState
          title="No attendance recorded yet"
          explanation="Classes have not started for this term, so there is no attendance figure to show."
        />
      </section>
    );
  }

  const short = attendance.standing === "short";

  return (
    <section
      aria-label="Overall attendance"
      className="rounded-[6px] border border-border bg-surface"
    >
      <div className="flex flex-wrap items-end justify-between gap-6 px-4 py-4">
        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Overall attendance
          </p>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              className={cn(
                "font-mono text-[30px] font-medium leading-none tabular-nums tracking-tight",
                short ? "text-[var(--status-short)]" : "text-foreground",
              )}
            >
              {/* `null` is impossible here because attendance is non-null, but the
                  percentage can still be null when nothing has been conducted. */}
              {formatPercentage(attendance.percentage)}
            </span>
            <span className="text-[13px] text-muted-foreground">
              required {formatPercentage(attendance.requiredPercentage)}
            </span>
          </div>
          <p className="mt-1.5 font-mono text-[12px] tabular-nums text-muted-foreground">
            {attendance.attended} attended · {attendance.missed} missed ·{" "}
            {attendance.conducted} conducted
          </p>
        </div>

        <div className="flex flex-col items-start gap-2 sm:items-end">
          <StandingIndicator standing={attendance.standing} />
          {attendance.standing === "short" && attendance.recovery.classesNeededToRecover ? (
            <p className="max-w-[32ch] text-[12px] leading-snug text-muted-foreground sm:text-right">
              Attending the next{" "}
              <span className="font-medium text-foreground">
                {attendance.recovery.classesNeededToRecover}
              </span>{" "}
              classes consecutively would restore eligibility.
            </p>
          ) : attendance.recovery.classesCanStillMiss ? (
            <p className="max-w-[32ch] text-[12px] leading-snug text-muted-foreground sm:text-right">
              You can miss{" "}
              <span className="font-medium text-foreground">
                {attendance.recovery.classesCanStillMiss}
              </span>{" "}
              more {attendance.recovery.classesCanStillMiss === 1 ? "class" : "classes"} and
              remain above the requirement.
            </p>
          ) : null}

          <AttendanceBreakdown attendance={attendance} />
        </div>
      </div>
    </section>
  );
}

/**
 * Present / late / excused / absent.
 *
 * Kept as a line of labelled figures rather than a bar or a donut: four numbers that
 * sum to the conducted count are easier to check against each other than four arc
 * segments, and a student comparing them is doing exactly that.
 */
function AttendanceBreakdown({
  attendance,
}: {
  readonly attendance: NonNullable<StudentDashboard["attendance"]>;
}) {
  const cells: ReadonlyArray<{ label: string; value: number }> = [
    { label: "Present", value: attendance.present },
    { label: "Late", value: attendance.late },
    { label: "Excused", value: attendance.excused },
    { label: "Absent", value: attendance.absent },
  ];

  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-1">
      {cells.map((cell) => (
        <div key={cell.label} className="flex items-baseline gap-1.5">
          <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">
            {cell.label}
          </dt>
          <dd className="font-mono text-[12px] tabular-nums text-foreground">{cell.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The shortage panel.
 *
 * It exists only when at least one subject is below the requirement, so a student who
 * is fine never sees it. The wording states the action, not just the problem.
 */
function ShortfallPanel({ data }: { readonly data: StudentDashboard }) {
  return (
    <section
      aria-labelledby="shortfall-heading"
      className="rounded-[6px] border border-[var(--status-short)]/35 bg-[var(--status-short)]/6"
    >
      <div className="flex items-start gap-2.5 px-4 pt-3.5">
        <AlertTriangle
          aria-hidden="true"
          className="mt-[2px] size-4 shrink-0 text-[var(--status-short)]"
        />
        <div>
          <h2 id="shortfall-heading" className="text-[13px] font-medium text-foreground">
            Below the attendance requirement
          </h2>
          <p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">
            {data.shortfallSubjects.length === 1
              ? "One subject is at or below the requirement."
              : `${data.shortfallSubjects.length} subjects are at or below the requirement.`}{" "}
            Speaking to your faculty adviser before the end of the term is usually how this is
            resolved.
          </p>
        </div>
      </div>

      <Table density="compact" className="mt-2">
        <TableCaption className="sr-only">
          Subjects below the attendance requirement, worst first
        </TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Subject</TableHead>
            <TableHead numeric>Conducted</TableHead>
            <TableHead numeric>Attended</TableHead>
            <TableHead numeric>Attendance</TableHead>
            <TableHead>Classes needed</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.shortfallSubjects.map((subject) => (
            <TableRow key={subject.offeringId}>
              <TableCell>
                <Link
                  href={`/attendance?offering=${subject.offeringId}`}
                  className="focus-ring rounded-[2px] hover:underline"
                >
                  <span className="font-mono text-[12px] text-muted-foreground">
                    {subject.courseCode}
                  </span>{" "}
                  <span className="text-foreground">{subject.courseTitle}</span>
                </Link>
              </TableCell>
              <TableCell numeric>{subject.conducted}</TableCell>
              <TableCell numeric>{subject.attended}</TableCell>
              <TableCell numeric className="text-[var(--status-short)]">
                {formatPercentage(subject.percentage)}
              </TableCell>
              <TableCell>
                {subject.classesNeededToRecover === null
                  ? "Not reachable this term"
                  : subject.classesNeededToRecover === 0
                    ? "—"
                    : `${subject.classesNeededToRecover} consecutive`}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

/**
 * The subject overview.
 *
 * The columns are exactly the ones a student needs to answer "am I safe in this
 * subject?" — conducted, attended, percentage, standing — plus the internal total where
 * one is configured. The percentage cell is monospaced so the decimal points line up and
 * a column can be scanned rather than read.
 */
function SubjectsTable({ subjects }: { readonly subjects: readonly StudentDashboardSubject[] }) {
  return (
    <section aria-labelledby="subjects-heading">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 id="subjects-heading" className="text-[13px] font-medium text-foreground">
          Subjects this term
        </h2>
        <p className="text-[11px] text-muted-foreground">
          {subjects.length} {subjects.length === 1 ? "subject" : "subjects"}
        </p>
      </div>

      <div className="rounded-[6px] border border-border bg-surface">
        {subjects.length === 0 ? (
          <EmptyState
            title="No subjects yet"
            explanation="You are not enrolled on any course offering for the current term. Contact the academic office if this looks wrong."
          />
        ) : (
          <Table density="compact">
            <TableCaption className="sr-only">
              Attendance and internal assessment standing for each subject
            </TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>Subject</TableHead>
                <TableHead numeric>Conducted</TableHead>
                <TableHead numeric>Attended</TableHead>
                <TableHead numeric>Attendance</TableHead>
                <TableHead>Standing</TableHead>
                <TableHead numeric>Internal</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {subjects.map((subject) => (
                <TableRow key={subject.offeringId}>
                  <TableCell>
                    <Link
                      href={`/attendance?offering=${subject.offeringId}`}
                      className="focus-ring rounded-[2px] hover:underline"
                    >
                      <span className="font-mono text-[12px] text-muted-foreground">
                        {subject.courseCode}
                      </span>{" "}
                      <span className="text-foreground">{subject.courseTitle}</span>
                    </Link>
                    {subject.instructors.length > 0 ? (
                      <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                        {subject.instructors.join(", ")}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell numeric>{subject.conducted}</TableCell>
                  <TableCell numeric>{subject.attended}</TableCell>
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
                  <TableCell numeric>
                    {subject.internalTotal === null ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <span className="inline-flex items-baseline gap-1">
                        <span>{formatMark(subject.internalTotal, subject.internalMaximum)}</span>
                        {!subject.internalComplete ? (
                          <Badge tone="neutral" glyph="*">
                            provisional
                          </Badge>
                        ) : null}
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </section>
  );
}

/** Recently published results, newest first. */
function RecentResults({ data }: { readonly data: StudentDashboard }) {
  return (
    <section aria-labelledby="recent-results-heading" className="min-w-0">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 id="recent-results-heading" className="text-[13px] font-medium text-foreground">
          Recently published results
        </h2>
        <Link
          href="/assessments"
          className="focus-ring rounded-[2px] text-[12px] text-muted-foreground hover:text-foreground hover:underline"
        >
          All results
        </Link>
      </div>

      <div className="rounded-[6px] border border-border bg-surface">
        {data.recentResults.length === 0 ? (
          <EmptyState
            title="Nothing published yet"
            explanation="Results appear here once your faculty member publishes them. Draft marks are never shown."
          />
        ) : (
          <ul className="divide-y divide-border">
            {data.recentResults.map((result) => (
              <li key={`${result.offeringId}-${result.assessmentId}`} className="px-4 py-2.5">
                <div className="flex items-baseline justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] text-foreground">{result.title}</p>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      <span className="font-mono">{result.courseCode}</span> ·{" "}
                      {result.courseTitle} · published {formatDate(result.publishedAt)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-mono text-[13px] tabular-nums text-foreground">
                      {result.status === "graded" && result.marks !== null
                        ? formatMark(result.marks, result.maxMarks)
                        : result.status === "absent"
                          ? "Absent"
                          : result.status === "not_submitted"
                            ? "Not submitted"
                            : "—"}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {result.percentage === null ? "—" : formatPercentage(result.percentage)}
                    </p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function AnnouncementsFeed({ data }: { readonly data: StudentDashboard }) {
  return (
    <section aria-labelledby="announcements-heading" className="min-w-0">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 id="announcements-heading" className="text-[13px] font-medium text-foreground">
          Announcements
        </h2>
        <Link
          href="/announcements"
          className="focus-ring rounded-[2px] text-[12px] text-muted-foreground hover:text-foreground hover:underline"
        >
          All
        </Link>
      </div>

      <div className="rounded-[6px] border border-border bg-surface">
        {data.announcements.length === 0 ? (
          <EmptyState title="No announcements" explanation="Nothing has been published to you recently." />
        ) : (
          <ul className="divide-y divide-border">
            {data.announcements.map((announcement) => (
              <li key={announcement.id} className="px-3 py-2.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[12.5px] font-medium leading-snug text-foreground">
                    {announcement.title}
                  </p>
                  {announcement.priority !== "normal" ? (
                    <Badge
                      tone={announcement.priority === "urgent" ? "short" : "warning"}
                      glyph="!"
                    >
                      {announcement.priority}
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-muted-foreground">
                  {announcement.body}
                </p>
                <p className="mt-1 text-[10.5px] text-muted-foreground">
                  {announcement.publishedAt ? formatDate(announcement.publishedAt) : "Draft"}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/**
 * The loading skeleton.
 *
 * Shaped like the content — a wide summary block, a table, two columns — so the page does
 * not visibly reflow when the data arrives. A centred spinner tells the user nothing
 * about what is coming.
 */
function DashboardSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading your dashboard</span>
      <div className="space-y-2">
        <Skeleton className="h-6 w-52" />
        <Skeleton className="h-3.5 w-80" />
      </div>
      <Skeleton className="h-[132px] w-full rounded-[6px]" />
      <div className="space-y-2">
        <Skeleton className="h-3.5 w-32" />
        <Skeleton className="h-[240px] w-full rounded-[6px]" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,340px)]">
        <Skeleton className="h-[180px] rounded-[6px]" />
        <Skeleton className="h-[180px] rounded-[6px]" />
      </div>
    </div>
  );
}