"use client";

import { useState } from "react";
import { Plus } from "lucide-react";

import { createAcademicTermRequestSchema, createAcademicYearRequestSchema } from "@ams/contracts";
import { Badge, Button, EmptyState, Skeleton, toast } from "@ams/ui";

import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { CreateDialog, type FieldDescriptor } from "@/components/admin/create-dialog";
import {
  useAcademicStructure,
  useCreateAcademicTerm,
  useCreateAcademicYear,
} from "@/lib/query/hooks";
import { formatDate } from "@/lib/format";

/**
 * Academic years and terms.
 *
 * The current term is marked explicitly, because "which term am I in?" is the single most
 * consequential piece of context in the product: attendance, offerings and marks all
 * resolve against it.
 */
export default function AdminTermsPage() {
  const structure = useAcademicStructure();
  const [dialog, setDialog] = useState<"year" | "term" | null>(null);
  const createYear = useCreateAcademicYear();
  const createTerm = useCreateAcademicTerm();

  if (structure.isPending) return <Skeleton className="h-[320px] w-full rounded-[6px]" />;
  if (structure.isError) {
    return <QueryErrorState error={structure.error} onRetry={() => void structure.refetch()} title="Academic calendar could not be loaded" />;
  }

  const { academicYears, academicTerms, currentTerm } = structure.data;

  const yearOptions = academicYears.map((year) => ({
    value: year.id,
    label: `${year.code} — ${year.name}`,
  }));

  const yearFields: readonly FieldDescriptor[] = [
    { name: "code", label: "Code", kind: "text", required: true, help: "e.g. 2025-2026" },
    { name: "name", label: "Name", kind: "text", required: true },
    { name: "startDate", label: "Starts", kind: "date", required: true },
    { name: "endDate", label: "Ends", kind: "date", required: true },
  ];

  const termFields: readonly FieldDescriptor[] = [
    { name: "academicYearId", label: "Academic year", kind: "select", required: true, options: yearOptions },
    { name: "code", label: "Code", kind: "text", required: true, help: "e.g. ODD-2025" },
    { name: "name", label: "Name", kind: "text", required: true },
    { name: "sequence", label: "Sequence", kind: "number", required: true, help: "1 for the first term of the year" },
    { name: "startDate", label: "Starts", kind: "date", required: true },
    { name: "endDate", label: "Ends", kind: "date", required: true },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Academic calendar"
        subtitle="Years and terms. Exactly one term may be current."
        meta={currentTerm ? <span>Current: {currentTerm.name}</span> : <span className="text-[var(--status-warning)]">No current term set</span>}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setDialog("year")}>
              <Plus aria-hidden="true" className="mr-1.5 size-3.5" />
              Add year
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={yearOptions.length === 0}
              onClick={() => setDialog("term")}
            >
              <Plus aria-hidden="true" className="mr-1.5 size-3.5" />
              Add term
            </Button>
          </div>
        }
      />

      <section aria-labelledby="years-heading">
        <h2 id="years-heading" className="mb-2 text-[13px] font-medium text-foreground">Academic years</h2>
        <div className="rounded-[6px] border border-border bg-surface">
          {academicYears.length === 0 ? (
            <EmptyState title="No academic years" explanation="Create a year before adding terms." />
          ) : (
            <ul className="divide-y divide-border">
              {academicYears.map((year) => (
                <li key={year.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <span>
                    <span className="text-[13px] text-foreground">{year.name}</span>
                    <span className="ml-2 font-mono text-[11px] text-muted-foreground">
                      {formatDate(year.startDate)} – {formatDate(year.endDate)}
                    </span>
                  </span>
                  {year.isCurrent ? <Badge tone="sufficient" glyph="✓">current</Badge> : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section aria-labelledby="terms-heading">
        <h2 id="terms-heading" className="mb-2 text-[13px] font-medium text-foreground">Terms</h2>
        <div className="rounded-[6px] border border-border bg-surface">
          {academicTerms.length === 0 ? (
            <EmptyState title="No terms" explanation="Create a term before creating course offerings." />
          ) : (
            <ul className="divide-y divide-border">
              {academicTerms.map((term) => (
                <li key={term.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <span>
                    <span className="text-[13px] text-foreground">{term.name}</span>
                    <span className="ml-2 font-mono text-[11px] text-muted-foreground">{term.code}</span>
                    <span className="ml-2 text-[11px] text-muted-foreground">
                      {formatDate(term.startDate)} – {formatDate(term.endDate)}
                    </span>
                  </span>
                  {term.isCurrent ? <Badge tone="sufficient" glyph="✓">current</Badge> : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <CreateDialog
        open={dialog === "year"}
        onOpenChange={(open) => setDialog(open ? "year" : null)}
        title="Add academic year"
        description="The institutional session, e.g. 2025–2026. Terms belong to a year."
        schema={createAcademicYearRequestSchema}
        fields={yearFields}
        submitLabel="Add year"
        defaultValues={{ code: "", name: "" }}
        onSubmit={async (values) => {
          await createYear.mutateAsync(values);
          toast.success(`Academic year ${values.code} created.`);
        }}
      />

      <CreateDialog
        open={dialog === "term"}
        onOpenChange={(open) => setDialog(open ? "term" : null)}
        title="Add academic term"
        description="Attendance and marks are organised by term, so a class can only be held inside one."
        schema={createAcademicTermRequestSchema}
        fields={termFields}
        submitLabel="Add term"
        defaultValues={{ sequence: 1, code: "", name: "" }}
        onSubmit={async (values) => {
          await createTerm.mutateAsync(values);
          toast.success(`Term ${values.code} created.`);
        }}
      />
    </div>
  );
}
