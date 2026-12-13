"use client";

import Link from "next/link";

import { Badge, EmptyState, Skeleton, Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow, cn } from "@ams/ui";

import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { useFacultyDashboard, useFacultyMonitoring } from "@/lib/query/hooks";
import { formatDate, formatPercentage } from "@/lib/format";

export default function FacultyOverviewPage() {
  const dashboard = useFacultyDashboard();
  const monitoring = useFacultyMonitoring({ from: isoDaysAgo(0), to: isoDaysAgo(0) });

  if (dashboard.isPending) return <FacultySkeleton />;
  if (dashboard.isError) {
    return (
      <QueryErrorState
        error={dashboard.error}
        onRetry={() => void dashboard.refetch()}
        title="Your teaching overview could not be loaded"
      />
    );
  }

  const data = dashboard.data;
  const totals = data.totals;

  return (
    <div className="space-y-6">
      <PageHeader
        title={data.faculty.fullName}
        subtitle={data.context.department?.name ?? "Faculty"}
        meta={
          <span>
            <span className="font-mono">{data.faculty.employeeCode}</span>
            {data.context.term ? ` · ${data.context.term.name}` : ""}
          </span>
        }
      />

      <section aria-labelledby="monitoring-heading">
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <h2 id="monitoring-heading" className="text-[13px] font-medium text-foreground">
            Today&rsquo;s attendance
          </h2>
          <Link href="/faculty/attendance" className="focus-ring rounded-[2px] text-[12px] text-muted-foreground hover:text-foreground hover:underline">
            Open marking
          </Link>
        </div>

        <div className="rounded-[6px] border border-border bg-surface">
          {monitoring.isPending ? (
            <div className="space-y-1 p-2">
              {Array.from({ length: 3 }).map((_, index) => (
                <Skeleton key={index} className="h-9 w-full" />
              ))}
            </div>
          ) : monitoring.isError ? (
            <div className="p-3">
              <QueryErrorState error={monitoring.error} onRetry={() => void monitoring.refetch()} title="Attendance status could not be loaded" />
            </div>
          ) : monitoring.data.classes.length === 0 ? (
            <EmptyState
              title="No classes today"
              explanation="You have nothing scheduled today. Tomorrow's classes appear here on the day."
            />
          ) : (
            <>
              <p className="border-b border-border px-4 py-2 text-[12.5px] text-foreground">
                {monitoring.data.summary}
              </p>
              <Table density="compact">
                <TableCaption className="sr-only">
                  Today&rsquo;s scheduled classes and their attendance status
                </TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Subject</TableHead>
                    <TableHead>Section</TableHead>
                    <TableHead>Timing</TableHead>
                    <TableHead>Attendance</TableHead>
                    <TableHead>Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {monitoring.data.classes
                    .filter((row) => row.state === "scheduled")
                    .map((row) => (
                      <TableRow key={row.occurrenceId}>
                        <TableCell className="whitespace-nowrap font-mono text-[11.5px]">
                          {formatDate(row.date)}
                        </TableCell>
                        <TableCell>
                          <span className="font-mono text-[11.5px] text-muted-foreground">{row.courseCode}</span>{" "}
                          <span className="text-foreground">{row.courseTitle}</span>
                        </TableCell>
                        <TableCell className="text-muted-foreground">{row.sectionName}</TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-[11.5px] text-muted-foreground">
                          {row.startTime}–{row.endTime}
                        </TableCell>
                        <TableCell>
                          <MonitoringBadge status={row.status} />
                        </TableCell>
                        <TableCell>
                          {row.actionHref ? (
                            <Link href={row.actionHref} className="focus-ring rounded-[2px] text-[12px] text-accent hover:underline">
                              {row.actionLabel}
                            </Link>
                          ) : (
                            <span className="text-[11.5px] text-muted-foreground" title="Attendance can only be recorded on the day of the class">
                              Window closed
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
            </>
          )}
        </div>
      </section>

      <section aria-label="Teaching load" className="rounded-[6px] border border-border bg-surface">
        <dl className="flex flex-wrap divide-border sm:divide-x">
          {[
            { label: "Offerings", value: totals.activeOfferings },
            { label: "Sections", value: totals.distinctSections },
            { label: "Students", value: totals.enrolledStudents },
            { label: "Pending attendance", value: totals.pendingAttendanceSessions, alert: totals.pendingAttendanceSessions > 0 },
            { label: "Draft assessments", value: totals.draftAssessments, alert: totals.draftAssessments > 0 },
            { label: "Students below requirement", value: totals.studentsBelowThreshold, alert: totals.studentsBelowThreshold > 0 },
          ].map((stat) => (
            <div key={stat.label} className="min-w-[140px] flex-1 px-4 py-3">
              <dt className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                {stat.label}
              </dt>
              <dd
                className={cn(
                  "mt-1 font-mono text-[18px] tabular-nums",
                  stat.alert ? "text-[var(--status-warning)]" : "text-foreground",
                )}
              >
                {stat.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {data.pendingAttendance.length > 0 ? (
        <section aria-labelledby="pending-attendance-heading">
          <h2 id="pending-attendance-heading" className="mb-2 text-[13px] font-medium text-foreground">
            Attendance awaiting submission
          </h2>
          <div className="rounded-[6px] border border-border bg-surface">
            <Table density="compact">
              <TableCaption className="sr-only">Class sessions whose roster is still a draft</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Period</TableHead>
                  <TableHead>Subject</TableHead>
                  <TableHead>Section</TableHead>
                  <TableHead>Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.pendingAttendance.map((session) => (
                  <TableRow key={session.sessionId}>
                    <TableCell className="whitespace-nowrap font-mono text-[12px]">{formatDate(session.date)}</TableCell>
                    <TableCell className="font-mono text-[12px]">{session.slot}</TableCell>
                    <TableCell className="font-mono text-[12px]">{session.courseCode}</TableCell>
                    <TableCell className="text-muted-foreground">{session.sectionName}</TableCell>
                    <TableCell>
                      <Link
                        href={`/faculty/attendance?session=${session.sessionId}`}
                        className="focus-ring rounded-[2px] text-[12px] text-accent hover:underline"
                      >
                        Finish roster
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      ) : null}

      {data.draftAssessments.length > 0 ? (
        <section aria-labelledby="draft-assessments-heading">
          <h2 id="draft-assessments-heading" className="mb-2 text-[13px] font-medium text-foreground">
            Assessments not yet published
          </h2>
          <div className="rounded-[6px] border border-border bg-surface">
            <ul className="divide-y divide-border">
              {data.draftAssessments.map((assessment) => (
                <li key={assessment.assessmentId} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] text-foreground">{assessment.title}</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      <span className="font-mono">{assessment.courseCode}</span>
                      {assessment.ungradedCount > 0 ? ` · ${assessment.ungradedCount} still to mark` : ""}
                    </p>
                  </div>
                  <Link
                    href={`/faculty/marks?assessment=${assessment.assessmentId}`}
                    className="focus-ring shrink-0 rounded-[2px] text-[12px] text-accent hover:underline"
                  >
                    Open grid
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      <section aria-labelledby="offerings-heading">
        <h2 id="offerings-heading" className="mb-2 text-[13px] font-medium text-foreground">
          Your offerings
        </h2>
        <div className="rounded-[6px] border border-border bg-surface">
          {data.assignments.length === 0 ? (
            <EmptyState
              title="No offerings assigned"
              explanation="You are not assigned to teach any course offering this term. An administrator assigns faculty to offerings."
            />
          ) : (
            <Table density="compact">
              <TableCaption className="sr-only">The offerings you teach this term</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Subject</TableHead>
                  <TableHead>Section</TableHead>
                  <TableHead numeric>Students</TableHead>
                  <TableHead numeric>Sessions</TableHead>
                  <TableHead numeric>Class attendance</TableHead>
                  <TableHead numeric>Below requirement</TableHead>
                  <TableHead>Marks</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.assignments.map((assignment) => (
                  <TableRow key={assignment.offeringId}>
                    <TableCell>
                      <span className="font-mono text-[12px] text-muted-foreground">{assignment.courseCode}</span>{" "}
                      <span className="text-foreground">{assignment.courseTitle}</span>
                      {assignment.role === "co_faculty" ? (
                        <Badge tone="neutral" glyph="•">
                          co-instructor
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{assignment.sectionName}</TableCell>
                    <TableCell numeric>{assignment.enrolledStudents}</TableCell>
                    <TableCell numeric>
                      {assignment.attendance.sessionsHeld}
                      {assignment.attendance.draftSessions > 0 ? (
                        <span className="ml-1 text-[10.5px] text-[var(--status-warning)]">
                          {assignment.attendance.draftSessions} draft
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell numeric>{formatPercentage(assignment.classAttendancePercentage)}</TableCell>
                    <TableCell numeric>
                      {assignment.studentsBelowThreshold > 0 ? (
                        <span className="text-[var(--status-short)]">{assignment.studentsBelowThreshold}</span>
                      ) : (
                        <span className="text-muted-foreground">0</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Link
                        href={`/faculty/marks?offering=${assignment.offeringId}`}
                        className="focus-ring rounded-[2px] text-[12px] text-accent hover:underline"
                      >
                        Enter marks
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </section>
    </div>
  );
}

function FacultySkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <span className="sr-only">Loading your teaching overview</span>
      <Skeleton className="h-6 w-56" />
      <Skeleton className="h-[76px] w-full rounded-[6px]" />
      <Skeleton className="h-[180px] w-full rounded-[6px]" />
    </div>
  );
}

function isoDaysAgo(days: number): string {
  const now = new Date();
  return new Date(now.getTime() - days * 86_400_000 - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
}

function MonitoringBadge({ status }: { readonly status: string }) {
  const label =
    status === "pending"
      ? "Pending"
      : status === "draft"
        ? "Draft"
        : status === "awaiting_submission"
          ? "Awaiting submission"
          : status === "submitted"
            ? "Submitted"
            : status === "upcoming"
              ? "Upcoming"
              : status === "in_progress"
                ? "In progress"
                : "Cancelled";
  const tone = status === "pending" ? "short" : status === "draft" ? "warning" : status === "submitted" ? "sufficient" : "neutral";
  const glyph = status === "pending" ? "!" : status === "submitted" ? "\u2713" : "\u25cb";
  return (
    <Badge tone={tone} glyph={glyph}>
      {label}
    </Badge>
  );
}
