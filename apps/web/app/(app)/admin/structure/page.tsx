"use client";

import { useState } from "react";
import { Plus } from "lucide-react";

import {
  createBatchRequestSchema,
  createDepartmentRequestSchema,
  createProgrammeRequestSchema,
  createSectionRequestSchema,
} from "@ams/contracts";
import { Badge, Button, EmptyState, Skeleton, toast } from "@ams/ui";

import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { CreateDialog, type FieldDescriptor } from "@/components/admin/create-dialog";
import {
  useAcademicStructure,
  useCreateBatch,
  useCreateDepartment,
  useCreateProgramme,
  useCreateSection,
} from "@/lib/query/hooks";

/**
 * Academic structure.
 *
 * ## The domain model this page makes visible
 *
 * The hierarchy is shown as four levels rather than one flat list because each answers a
 * different question and they are created in dependency order: a programme needs a
 * department, a batch needs a programme, a section needs a batch. The create forms are
 * therefore on the tab for the level they belong to, and each select is fed by the level
 * above it — so the form cannot be used to construct an orphan record.
 *
 * ## Why tabs and not a tree
 *
 * A tree would show the containment but would make "add a batch" a per-node action. At this
 * size (dozens of records) a tab per level with a full table is easier to scan and easier to
 * explain, and the parent is shown as a column so the containment is still visible.
 */
type Tab = "departments" | "programmes" | "batches" | "sections";

export default function AdminStructurePage() {
  const structure = useAcademicStructure();
  const [tab, setTab] = useState<Tab>("departments");
  const [dialog, setDialog] = useState<Tab | null>(null);

  const createDepartment = useCreateDepartment();
  const createProgramme = useCreateProgramme();
  const createBatch = useCreateBatch();
  const createSection = useCreateSection();

  if (structure.isPending) return <Skeleton className="h-[420px] w-full rounded-[6px]" />;
  if (structure.isError) {
    return (
      <QueryErrorState
        error={structure.error}
        onRetry={() => void structure.refetch()}
        title="The academic structure could not be loaded"
      />
    );
  }

  const data = structure.data;

  const departmentOptions = data.departments.map((entry) => ({
    value: entry.id,
    label: `${entry.code} — ${entry.name}`,
  }));
  const programmeOptions = data.programmes.map((entry) => ({
    value: entry.id,
    label: `${entry.code} — ${entry.name}`,
  }));
  const batchOptions = data.batches.map((entry) => ({
    value: entry.id,
    label: `${entry.code} — ${entry.name}`,
  }));

  /** Field descriptors per entity. Presentation only — the schema is the rule. */
  const fields: Record<Tab, readonly FieldDescriptor[]> = {
    departments: [
      { name: "code", label: "Code", kind: "text", required: true, help: "Short identifier, e.g. CSE" },
      { name: "name", label: "Name", kind: "text", required: true },
      { name: "shortName", label: "Short name", kind: "text" },
    ],
    programmes: [
      { name: "code", label: "Code", kind: "text", required: true, help: "e.g. BTCS" },
      { name: "name", label: "Name", kind: "text", required: true },
      { name: "departmentId", label: "Department", kind: "select", required: true, options: departmentOptions },
      { name: "durationYears", label: "Duration (years)", kind: "number", required: true },
      { name: "totalTerms", label: "Total terms", kind: "number", help: "Leave blank if not fixed" },
    ],
    batches: [
      { name: "code", label: "Code", kind: "text", required: true, help: "e.g. BTCS-2023" },
      { name: "name", label: "Name", kind: "text", required: true },
      { name: "programmeId", label: "Programme", kind: "select", required: true, options: programmeOptions },
      { name: "admissionYear", label: "Admission year", kind: "number", required: true },
      { name: "expectedGraduationYear", label: "Expected graduation year", kind: "number" },
    ],
    sections: [
      { name: "batchId", label: "Batch", kind: "select", required: true, options: batchOptions },
      { name: "code", label: "Code", kind: "text", required: true, help: "Unique within the batch, e.g. A" },
      { name: "name", label: "Name", kind: "text", required: true, help: "e.g. CSE 23-A" },
      { name: "capacity", label: "Capacity", kind: "number" },
    ],
  };

  const createLabels: Record<Tab, string> = {
    departments: "Create department",
    programmes: "Create programme",
    batches: "Create batch",
    sections: "Create section",
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Academic structure"
        subtitle="Departments, programmes, batches and sections. Records are archived, never deleted."
        meta={
          <span>
            {data.departments.length} departments · {data.programmes.length} programmes ·{" "}
            {data.batches.length} batches · {data.sections.length} sections
          </span>
        }
        actions={
          <div className="flex items-center gap-2">
            <Button variant="primary" size="sm" onClick={() => setDialog(tab)} disabled={!canCreate(tab, { departmentOptions, programmeOptions, batchOptions })}>
              <Plus aria-hidden="true" className="mr-1.5 size-3.5" />
              {createLabels[tab]}
            </Button>
          </div>
        }
      />

      <div role="tablist" aria-label="Structure level" className="flex gap-1 border-b border-border">
        {(["departments", "programmes", "batches", "sections"] as const).map((level) => (
          <button
            key={level}
            role="tab"
            type="button"
            aria-selected={tab === level}
            onClick={() => setTab(level)}
            className={
              tab === level
                ? "focus-ring -mb-px border-b-2 border-accent px-3 py-2 text-[12.5px] font-medium capitalize text-foreground"
                : "focus-ring -mb-px border-b-2 border-transparent px-3 py-2 text-[12.5px] capitalize text-muted-foreground hover:text-foreground"
            }
          >
            {level}
          </button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-[6px] border border-border bg-surface">
        {tab === "departments" ? (
          data.departments.length === 0 ? (
            <EmptyState title="No departments" explanation="Create a department first — programmes belong to one." />
          ) : (
            <table className="w-full border-collapse text-[12.5px]">
              <caption className="sr-only">Departments</caption>
              <thead>
                <tr className="border-b border-border bg-surface-raised text-left">
                  <Th>Code</Th>
                  <Th>Name</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.departments.map((entry) => (
                  <tr key={entry.id}>
                    <Td mono>{entry.code}</Td>
                    <Td>{entry.name}</Td>
                    <Td><StatusBadge status={entry.status} /></Td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : tab === "programmes" ? (
          data.programmes.length === 0 ? (
            <EmptyState title="No programmes" explanation="Create a programme and assign it to a department." />
          ) : (
            <table className="w-full border-collapse text-[12.5px]">
              <caption className="sr-only">Programmes</caption>
              <thead>
                <tr className="border-b border-border bg-surface-raised text-left">
                  <Th>Code</Th>
                  <Th>Name</Th>
                  <Th>Department</Th>
                  <Th align="right">Years</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.programmes.map((entry) => (
                  <tr key={entry.id}>
                    <Td mono>{entry.code}</Td>
                    <Td>{entry.name}</Td>
                    <Td muted>{entry.department?.name ?? "—"}</Td>
                    <Td align="right" mono>{entry.durationYears}</Td>
                    <Td><StatusBadge status={entry.status} /></Td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : tab === "batches" ? (
          data.batches.length === 0 ? (
            <EmptyState title="No batches" explanation="A batch is one intake, e.g. BTCS 2023." />
          ) : (
            <table className="w-full border-collapse text-[12.5px]">
              <caption className="sr-only">Batches</caption>
              <thead>
                <tr className="border-b border-border bg-surface-raised text-left">
                  <Th>Code</Th>
                  <Th>Name</Th>
                  <Th>Programme</Th>
                  <Th align="right">Admitted</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.batches.map((entry) => (
                  <tr key={entry.id}>
                    <Td mono>{entry.code}</Td>
                    <Td>{entry.name}</Td>
                    <Td muted>{entry.programme?.name ?? "—"}</Td>
                    <Td align="right" mono>{entry.admissionYear}</Td>
                    <Td><StatusBadge status={entry.status} /></Td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : data.sections.length === 0 ? (
          <EmptyState title="No sections" explanation="A section is the teaching group inside a batch." />
        ) : (
          <table className="w-full border-collapse text-[12.5px]">
            <caption className="sr-only">Sections</caption>
            <thead>
              <tr className="border-b border-border bg-surface-raised text-left">
                <Th>Code</Th>
                <Th>Name</Th>
                <Th>Programme</Th>
                <Th align="right">Students</Th>
                <Th align="right">Capacity</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.sections.map((entry) => (
                <tr key={entry.id}>
                  <Td mono>{entry.code}</Td>
                  <Td>{entry.name}</Td>
                  <Td muted>{entry.programme?.name ?? "—"}</Td>
                  <Td align="right" mono>{entry.studentCount}</Td>
                  <Td align="right" mono>{entry.capacity ?? "—"}</Td>
                  <Td><StatusBadge status={entry.status} /></Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* ————————————————————————————— create dialogs ————————————————————————————— */}

      <CreateDialog
        open={dialog === "departments"}
        onOpenChange={(open) => setDialog(open ? "departments" : null)}
        title="Create department"
        description="Departments own programmes and course definitions."
        schema={createDepartmentRequestSchema}
        fields={fields.departments}
        submitLabel="Create department"
        defaultValues={{ code: "", name: "", shortName: "" }}
        onSubmit={async (values) => {
          await createDepartment.mutateAsync(values);
          toast.success(`Department ${values.code} created.`);
        }}
      />

      <CreateDialog
        open={dialog === "programmes"}
        onOpenChange={(open) => setDialog(open ? "programmes" : null)}
        title="Create programme"
        description="A programme is the degree a student is enrolled in, e.g. B.Tech CSE."
        schema={createProgrammeRequestSchema}
        fields={fields.programmes}
        submitLabel="Create programme"
        defaultValues={{ code: "", name: "", durationYears: 4 }}
        onSubmit={async (values) => {
          await createProgramme.mutateAsync(values);
          toast.success(`Programme ${values.code} created.`);
        }}
      />

      <CreateDialog
        open={dialog === "batches"}
        onOpenChange={(open) => setDialog(open ? "batches" : null)}
        title="Create batch"
        description="A batch is one intake year for a programme."
        schema={createBatchRequestSchema}
        fields={fields.batches}
        submitLabel="Create batch"
        defaultValues={{ code: "", name: "", admissionYear: new Date().getFullYear() }}
        onSubmit={async (values) => {
          await createBatch.mutateAsync(values);
          toast.success(`Batch ${values.code} created.`);
        }}
      />

      <CreateDialog
        open={dialog === "sections"}
        onOpenChange={(open) => setDialog(open ? "sections" : null)}
        title="Create section"
        description="A section is the teaching group inside a batch. Section codes are unique within their batch."
        schema={createSectionRequestSchema}
        fields={fields.sections}
        submitLabel="Create section"
        defaultValues={{ code: "", name: "" }}
        onSubmit={async (values) => {
          await createSection.mutateAsync(values);
          toast.success(`Section ${values.code} created.`);
        }}
      />
    </div>
  );
}

/** A level cannot be created until the level above it exists. */
function canCreate(
  tab: Tab,
  options: { departmentOptions: unknown[]; programmeOptions: unknown[]; batchOptions: unknown[] },
): boolean {
  if (tab === "departments") return true;
  if (tab === "programmes") return options.departmentOptions.length > 0;
  if (tab === "batches") return options.programmeOptions.length > 0;
  return options.batchOptions.length > 0;
}

function Th({ children, align }: { readonly children: React.ReactNode; readonly align?: "right" }) {
  return (
    <th
      scope="col"
      className={
        align === "right"
          ? "whitespace-nowrap px-3 py-1.5 text-right text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground"
          : "whitespace-nowrap px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground"
      }
    >
      {children}
    </th>
  );
}

function Td({
  children,
  mono,
  muted,
  align,
}: {
  readonly children: React.ReactNode;
  readonly mono?: boolean;
  readonly muted?: boolean;
  readonly align?: "right";
}) {
  return (
    <td
      className={[
        "px-3 py-1.5",
        align === "right" ? "text-right tabular-nums" : "",
        mono ? "font-mono text-[11.5px]" : "",
        muted ? "text-muted-foreground" : "text-foreground",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
    </td>
  );
}

function StatusBadge({ status }: { readonly status: string }) {
  return (
    <Badge tone={status === "active" ? "sufficient" : "neutral"} glyph={status === "active" ? "✓" : "–"}>
      {status}
    </Badge>
  );
}

