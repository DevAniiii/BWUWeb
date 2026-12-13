"use client";

import Link from "next/link";

import { EmptyState, Skeleton, cn } from "@ams/ui";

import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { useAdminDashboard } from "@/lib/query/hooks";
import { formatPercentage, formatRelative } from "@/lib/format";

/**
 * The administrator overview.
 *
 * ## A worklist, not a scoreboard
 *
 * The page answers two questions in order: *is anything wrong?* and *what is waiting for
 * me?* Institution totals are shown, but as a single line of figures rather than a grid of
 * tiles — an administrator does not need to be told how many students exist every time
 * they sign in, they need to know that nine correction requests are pending and three
 * background jobs have failed.
 *
 * Every queue links to the screen that clears it. A number that cannot be acted on is
 * decoration.
 */
export default function AdminOverviewPage() {
  const dashboard = useAdminDashboard();

  if (dashboard.isPending) return <AdminSkeleton />;
  if (dashboard.isError) {
    return (
      <QueryErrorState
        error={dashboard.error}
        onRetry={() => void dashboard.refetch()}
        title="The institution overview could not be loaded"
      />
    );
  }

  const data = dashboard.data;
  const workflow = data.workflow;

  const queues = [
    { label: "Correction requests", value: workflow.pendingCorrectionRequests, href: "/admin/corrections", noun: "awaiting review" },
    { label: "Draft assessments", value: workflow.draftAssessments, href: "/admin/offerings", noun: "not yet published" },
    { label: "Unsubmitted attendance", value: workflow.unsubmittedAttendanceSessions, href: "/admin/audit", noun: "rosters still in draft" },
    { label: "Failing jobs", value: workflow.failingJobs, href: "/admin", noun: "need attention" },
  ].filter((queue) => queue.value > 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Institution overview"
        subtitle={data.term ? data.term.name : "No current academic term is set"}
        meta={<span>{data.counts.students} students · {data.counts.faculty} faculty</span>}
      />

      {/* Institution totals as one line of labelled figures. */}
      <section aria-label="Institution totals" className="rounded-[6px] border border-border bg-surface">
        <dl className="flex flex-wrap divide-border sm:divide-x">
          {[
            { label: "Students", value: data.counts.students },
            { label: "Faculty", value: data.counts.faculty },
            { label: "Departments", value: data.counts.departments },
            { label: "Programmes", value: data.counts.programmes },
            { label: "Sections", value: data.counts.sections },
            { label: "Offerings", value: data.counts.activeOfferings },
            { label: "Courses", value: data.counts.courses },
          ].map((stat) => (
            <div key={stat.label} className="min-w-[110px] flex-1 px-4 py-3">
              <dt className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">{stat.label}</dt>
              <dd className="mt-1 font-mono text-[17px] tabular-nums text-foreground">{stat.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {queues.length > 0 ? (
        <section aria-labelledby="queues-heading">
          <h2 id="queues-heading" className="mb-2 text-[13px] font-medium text-foreground">
            Waiting for attention
          </h2>
          <ul className="divide-y divide-border rounded-[6px] border border-border bg-surface">
            {queues.map((queue) => (
              <li key={queue.label}>
                <Link href={queue.href} className="focus-ring flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-surface-raised/50">
                  <span className="text-[13px] text-foreground">{queue.label}</span>
                  <span className="flex items-baseline gap-2">
                    <span className={cn("font-mono text-[14px] tabular-nums", "text-[var(--status-warning)]")}>
                      {queue.value}
                    </span>
                    <span className="text-[11px] text-muted-foreground">{queue.noun}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <div className="rounded-[6px] border border-border bg-surface">
          <EmptyState title="Nothing is waiting" explanation="There are no pending correction requests, draft assessments or failed jobs." />
        </div>
      )}

      <section aria-labelledby="attendance-heading">
        <h2 id="attendance-heading" className="mb-2 text-[13px] font-medium text-foreground">
          Attendance across the institution
        </h2>
        <div className="rounded-[6px] border border-border bg-surface px-4 py-3">
          <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2">
            <span>
              <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">Overall</span>
              <span className="ml-2 font-mono text-[18px] tabular-nums text-foreground">
                {formatPercentage(data.attendance.institutionPercentage)}
              </span>
            </span>
            <span>
              <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">Students below requirement</span>
              <span className={cn("ml-2 font-mono text-[18px] tabular-nums", data.attendance.studentsBelowThreshold > 0 ? "text-[var(--status-short)]" : "text-foreground")}>
                {data.attendance.studentsBelowThreshold}
              </span>
            </span>
            <span>
              <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">Subjects below requirement</span>
              <span className="ml-2 font-mono text-[18px] tabular-nums text-foreground">{data.attendance.subjectsBelowThreshold}</span>
            </span>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Computed as attended ÷ conducted across every submitted class — not as an average of
            subject percentages, which would weight a subject with two classes equally with one
            that has forty.
          </p>
        </div>
      </section>

      <section aria-labelledby="activity-heading">
        <div className="mb-2 flex items-baseline justify-between">
          <h2 id="activity-heading" className="text-[13px] font-medium text-foreground">
            Recent activity
          </h2>
          <Link href="/admin/audit" className="focus-ring rounded-[2px] text-[12px] text-muted-foreground hover:text-foreground hover:underline">
            Full audit trail
          </Link>
        </div>
        <div className="rounded-[6px] border border-border bg-surface">
          {data.recentAudit.length === 0 ? (
            <EmptyState title="No activity yet" explanation="Academic and administrative changes will appear here." />
          ) : (
            <ul className="divide-y divide-border">
              {data.recentAudit.map((entry) => (
                <li key={entry.id} className="flex items-baseline justify-between gap-3 px-4 py-2">
                  <span className="min-w-0">
                    <span className="text-[12.5px] text-foreground">{entry.actionLabel}</span>
                    <span className="ml-1.5 text-[11px] text-muted-foreground">
                      {entry.actorName ?? "system"} · {entry.resourceType}
                    </span>
                  </span>
                  <span className="shrink-0 text-[10.5px] text-muted-foreground">{formatRelative(entry.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}

function AdminSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <span className="sr-only">Loading the institution overview</span>
      <Skeleton className="h-6 w-64" />
      <Skeleton className="h-[76px] w-full rounded-[6px]" />
      <Skeleton className="h-[160px] w-full rounded-[6px]" />
    </div>
  );
}
