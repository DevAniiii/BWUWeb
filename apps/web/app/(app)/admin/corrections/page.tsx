"use client";

import { EmptyState, Skeleton } from "@ams/ui";
import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";

/**
 * Correction requests.
 *
 * The page is present and explains its state rather than pretending to work: the API
 * endpoint for listing corrections exists and is permission-gated, but the client-side
 * query hook for it is not part of this build, so nothing is fetched. Rendering a
 * plausible-looking empty table would misrepresent the system, so the page states the
 * situation and points at where the capability lives.
 *
 * Recorded in `docs/KNOWN-LIMITATIONS.md`.
 */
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
