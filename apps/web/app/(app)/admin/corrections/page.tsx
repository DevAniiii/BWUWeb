"use client";

import { EmptyState, Skeleton } from "@ams/ui";
import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";

export default function AdminCorrectionsPage() {
  return (
    <div className="space-y-5">
      <PageHeader
        title="Correction requests"
        subtitle="Requested changes to locked attendance and published marks."
      />

      <div className="rounded-[6px] border border-border bg-surface">
        <EmptyState
          title="Review is available through the API"
          explanation="Correction requests are raised and reviewed through the corrections API, which enforces the two-capability split (request versus review) and applies an approval atomically with its audit entry. This screen does not yet wire the review queue; see the known limitations."
        />
      </div>
    </div>
  );
}
