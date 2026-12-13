"use client";

import { EmptyState, Skeleton } from "@ams/ui";
import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { useAuditLogs, useSession } from "@/lib/query/hooks";
import { formatDateTime } from "@/lib/format";

/**
 * The faculty member's own activity.
 *
 * This answers a question faculty actually ask — "did my submission save?" — without
 * giving them the institution-wide audit trail. It reads the same append-only log,
 * filtered to their own account by the server.
 */
export default function FacultyJournalPage() {
  const session = useSession();
  const logs = useAuditLogs({ pageSize: 50 });

  if (logs.isPending) return <Skeleton className="h-[320px] w-full rounded-[6px]" />;
  if (logs.isError) {
    return <QueryErrorState error={logs.error} onRetry={() => void logs.refetch()} title="Your activity could not be loaded" />;
  }

  const mine = logs.data.data.filter((entry) => entry.actor?.id === session.data?.user.id);

  return (
    <div className="space-y-5">
      <PageHeader title="My activity" subtitle="Academic changes recorded against your account." />
      <div className="rounded-[6px] border border-border bg-surface">
        {mine.length === 0 ? (
          <EmptyState title="No recorded activity" explanation="Attendance submissions, marks and corrections you make will appear here." />
        ) : (
          <ul className="divide-y divide-border">
            {mine.map((entry) => (
              <li key={entry.id} className="px-4 py-2.5">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-[12.5px] text-foreground">{entry.actionLabel}</p>
                  <p className="shrink-0 font-mono text-[10.5px] text-muted-foreground">{formatDateTime(entry.at)}</p>
                </div>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {entry.resourceType}
                  {entry.resourceLabel ? ` · ${entry.resourceLabel}` : ""}
                  {entry.reason ? ` · ${entry.reason}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
