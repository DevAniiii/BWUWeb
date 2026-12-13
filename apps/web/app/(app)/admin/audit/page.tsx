"use client";

import { useState } from "react";

import { EmptyState, Input, Pagination, Skeleton } from "@ams/ui";
import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { useAuditLogs } from "@/lib/query/hooks";
import { formatDateTime } from "@/lib/format";

/**
 * The audit trail.
 *
 * Append-only by construction: there is no edit or delete affordance here because the API
 * exposes none, and a trail an administrator can rewrite is not evidence.
 *
 * Each row shows the actor, the action, the record and the correlation id, so a dispute can
 * be traced from what a user saw to what the server recorded.
 */
export default function AdminAuditPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const logs = useAuditLogs({ page, pageSize: 50, search: search.trim() || undefined });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit trail"
        subtitle="Every academic and administrative change, with its author. Append-only."
        actions={
          <Input
            type="search"
            placeholder="Search resource or reason"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            aria-label="Search the audit trail"
            className="w-[260px]"
          />
        }
      />

      {logs.isPending ? (
        <Skeleton className="h-[400px] w-full rounded-[6px]" />
      ) : logs.isError ? (
        <QueryErrorState error={logs.error} onRetry={() => void logs.refetch()} title="The audit trail could not be loaded" />
      ) : (
        <>
          <div className="overflow-x-auto rounded-[6px] border border-border bg-surface">
            {logs.data.data.length === 0 ? (
              <EmptyState title="No audit entries" explanation="Changes will be recorded here as they happen." />
            ) : (
              <table className="w-full border-collapse text-[12.5px]">
                <caption className="sr-only">Audit entries, newest first</caption>
                <thead>
                  <tr className="border-b border-border bg-surface-raised text-left">
                    {["When", "Action", "Actor", "Resource", "Reason", "Request"].map((label) => (
                      <th key={label} scope="col" className="whitespace-nowrap px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {logs.data.data.map((entry) => (
                    <tr key={entry.id}>
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11px] text-muted-foreground">{formatDateTime(entry.at)}</td>
                      <td className="px-3 py-1.5 text-foreground">{entry.actionLabel}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{entry.actor?.name ?? "system"}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">
                        {entry.resourceType}
                        {entry.resourceLabel ? ` · ${entry.resourceLabel}` : ""}
                      </td>
                      <td className="max-w-[24ch] truncate px-3 py-1.5 text-muted-foreground">{entry.reason ?? "—"}</td>
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[10.5px] text-muted-foreground">{entry.requestId?.slice(0, 8) ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <Pagination
            page={logs.data.pagination.page}
            pageSize={logs.data.pagination.pageSize}
            total={logs.data.pagination.total}
            totalPages={logs.data.pagination.totalPages}
            itemLabel="entries"
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
}
