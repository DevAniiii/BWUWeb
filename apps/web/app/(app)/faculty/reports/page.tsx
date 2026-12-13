"use client";

import { useState } from "react";

import { EmptyState, Skeleton, cn } from "@ams/ui";
import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { useAttendanceReport, useFacultyDashboard } from "@/lib/query/hooks";
import { formatPercentage } from "@/lib/format";

/**
 * Course-level attendance report.
 *
 * Table-first, because every value here is a number a faculty member compares across
 * students; a chart of the same data would be read once and could not be sorted or
 * copied into a spreadsheet.
 *
 * The distribution bar is the single exception: four proportions of one whole are easier
 * to judge as a segmented line than as four percentages, so it earns its place — and the
 * numbers are printed beside it so the bar is redundant rather than load-bearing.
 */
export default function FacultyReportsPage() {
  const dashboard = useFacultyDashboard();
  const assignments = dashboard.data?.assignments ?? [];
  const [offeringId, setOfferingId] = useState<string | null>(null);
  const selected = offeringId ?? assignments[0]?.offeringId ?? null;
  const report = useAttendanceReport(selected);

  if (dashboard.isPending) return <Skeleton className="h-[360px] w-full rounded-[6px]" />;
  if (dashboard.isError) {
    return <QueryErrorState error={dashboard.error} onRetry={() => void dashboard.refetch()} title="Your offerings could not be loaded" />;
  }
  if (assignments.length === 0) {
    return <EmptyState title="No offerings assigned" explanation="There is no course to report on until you are assigned to one." />;
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Course reports"
        subtitle="Attendance distribution and the students who need attention."
        actions={
          <select
            aria-label="Choose an offering"
            className="focus-ring h-8 rounded-[4px] border border-border bg-surface px-2 text-[12.5px]"
            value={selected ?? ""}
            onChange={(event) => setOfferingId(event.target.value)}
          >
            {assignments.map((assignment) => (
              <option key={assignment.offeringId} value={assignment.offeringId}>
                {assignment.courseCode} — {assignment.sectionName}
              </option>
            ))}
          </select>
        }
      />

      {report.isPending ? (
        <Skeleton className="h-[300px] w-full rounded-[6px]" />
      ) : report.isError ? (
        <QueryErrorState error={report.error} onRetry={() => void report.refetch()} title="The report could not be loaded" />
      ) : report.data.totals === null ? (
        <div className="rounded-[6px] border border-border bg-surface">
          <EmptyState title="No classes held yet" explanation="Attendance can only be reported once at least one class has been submitted." />
        </div>
      ) : (
        <>
          <section className="rounded-[6px] border border-border bg-surface px-4 py-3">
            <h2 className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">Distribution</h2>
            <div className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-surface-raised" role="img"
                 aria-label={report.data.distribution.map((entry) => `${entry.status} ${entry.percentage}%`).join(", ")}>
              {report.data.distribution.map((entry) => (
                <span
                  key={entry.status}
                  className={cn(
                    "h-full",
                    entry.status === "present" && "bg-[var(--status-sufficient)]",
                    entry.status === "late" && "bg-[var(--status-warning)]",
                    entry.status === "excused" && "bg-[var(--status-neutral)]",
                    entry.status === "absent" && "bg-[var(--status-short)]",
                  )}
                  style={{ width: `${entry.percentage}%` }}
                />
              ))}
            </div>
            <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
              {report.data.distribution.map((entry) => (
                <li key={entry.status} className="text-[11.5px] text-muted-foreground">
                  <span className="capitalize">{entry.status}</span>{" "}
                  <span className="font-mono text-foreground">{entry.count}</span>{" "}
                  <span className="font-mono">({formatPercentage(entry.percentage)})</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 font-mono text-[11px] text-muted-foreground">
              {report.data.totals.sessionsHeld} held · {report.data.totals.sessionsDraft} draft ·{" "}
              {report.data.totals.sessionsCancelled} cancelled · class attendance{" "}
              {formatPercentage(report.data.totals.classPercentage)}
            </p>
          </section>

          <section aria-labelledby="students-heading">
            <div className="mb-2 flex items-baseline justify-between">
              <h2 id="students-heading" className="text-[13px] font-medium text-foreground">Students</h2>
              <p className="text-[11px] text-muted-foreground">
                {report.data.belowThreshold} below the {formatPercentage(report.data.policy.minimumAttendancePercentage)} requirement
              </p>
            </div>
            <div className="overflow-x-auto rounded-[6px] border border-border bg-surface">
              <table className="w-full border-collapse text-[12.5px]">
                <caption className="sr-only">Attendance for each student, worst first</caption>
                <thead>
                  <tr className="border-b border-border bg-surface-raised text-left">
                    {["Enrolment", "Student", "Conducted", "Present", "Absent", "Late", "Excused", "Attendance", "Standing"].map((label) => (
                      <th key={label} scope="col" className="whitespace-nowrap px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {report.data.students.map((student) => (
                    <tr key={student.studentUserId}>
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11.5px] text-muted-foreground">{student.enrollmentNumber}</td>
                      <td className="px-3 py-1.5 text-foreground">{student.fullName}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{student.conducted}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{student.present}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{student.absent}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{student.late}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{student.excused}</td>
                      <td className={cn("px-3 py-1.5 text-right font-mono tabular-nums", student.standing === "short" && "text-[var(--status-short)]")}>
                        {formatPercentage(student.percentage)}
                      </td>
                      <td className="px-3 py-1.5 capitalize text-muted-foreground">{student.standing.replace("_", " ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
