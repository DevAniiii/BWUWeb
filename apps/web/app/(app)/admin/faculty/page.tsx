"use client";

import { useState } from "react";
import { Plus } from "lucide-react";

import { createFacultyRequestSchema } from "@ams/contracts";
import { Button, EmptyState, Input, Pagination, Skeleton, toast } from "@ams/ui";
import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { CreateDialog, type FieldDescriptor } from "@/components/admin/create-dialog";
import { useAcademicStructure, useAdminFaculty, useCreateFaculty } from "@/lib/query/hooks";

/** Faculty accounts, searchable server-side. */
export default function AdminFacultyPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [temporaryPassword, setTemporaryPassword] = useState<string | null>(null);

  const faculty = useAdminFaculty({ page, pageSize: 25, search: search.trim() || undefined });
  const structure = useAcademicStructure();
  const createFaculty = useCreateFaculty();

  const departmentOptions = (structure.data?.departments ?? []).map((entry) => ({
    value: entry.id,
    label: `${entry.code} — ${entry.name}`,
  }));

  const fields: readonly FieldDescriptor[] = [
    { name: "fullName", label: "Full name", kind: "text", required: true },
    { name: "email", label: "Email address", kind: "email", required: true, help: "Used to sign in" },
    { name: "employeeCode", label: "Employee code", kind: "text", required: true },
    { name: "departmentId", label: "Department", kind: "select", required: true, options: departmentOptions },
    { name: "designation", label: "Designation", kind: "text", help: "e.g. Assistant Professor" },
    { name: "phone", label: "Phone", kind: "tel" },
    { name: "joiningDate", label: "Joining date", kind: "date" },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Faculty"
        subtitle="Teaching accounts and their departments."
        actions={
          <div className="flex items-center gap-2">
            <Input
              type="search"
              placeholder="Search name or employee code"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              aria-label="Search faculty"
              className="w-[240px]"
            />
            <Button
              variant="primary"
              size="sm"
              disabled={departmentOptions.length === 0}
              onClick={() => {
                setTemporaryPassword(null);
                setCreating(true);
              }}
            >
              <Plus aria-hidden="true" className="mr-1.5 size-3.5" />
              Add faculty
            </Button>
          </div>
        }
      />

      {faculty.isPending ? (
        <Skeleton className="h-[320px] w-full rounded-[6px]" />
      ) : faculty.isError ? (
        <QueryErrorState error={faculty.error} onRetry={() => void faculty.refetch()} title="Faculty could not be loaded" />
      ) : (
        <>
          <div className="overflow-x-auto rounded-[6px] border border-border bg-surface">
            {faculty.data.data.length === 0 ? (
              <EmptyState title="No faculty found" explanation={search ? "No account matches that search." : "No faculty accounts exist yet."} />
            ) : (
              <table className="w-full border-collapse text-[12.5px]">
                <caption className="sr-only">Faculty accounts</caption>
                <thead>
                  <tr className="border-b border-border bg-surface-raised text-left">
                    {["Employee code", "Name", "Department", "Designation", "Status", "Email"].map((label) => (
                      <th key={label} scope="col" className="whitespace-nowrap px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {faculty.data.data.map((member) => (
                    <tr key={member.id}>
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11.5px]">{member.employeeCode}</td>
                      <td className="px-3 py-1.5 text-foreground">{member.fullName}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{member.department?.name ?? "—"}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{member.designation ?? "—"}</td>
                      <td className="px-3 py-1.5 capitalize text-muted-foreground">{member.status}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{member.email ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <Pagination
            page={faculty.data.pagination.page}
            pageSize={faculty.data.pagination.pageSize}
            total={faculty.data.pagination.total}
            totalPages={faculty.data.pagination.totalPages}
            itemLabel="faculty"
            onPageChange={setPage}
          />
        </>
      )}

      <CreateDialog
        open={creating}
        onOpenChange={setCreating}
        title="Create faculty account"
        description="Faculty can only manage the course offerings they are assigned to."
        schema={createFacultyRequestSchema}
        fields={fields}
        submitLabel="Create faculty"
        defaultValues={{ requirePasswordChange: true }}
        notice={
          temporaryPassword ? (
            <div className="rounded-[4px] border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/8 px-3 py-2">
              <p className="text-[12px] font-medium text-foreground">Temporary password — shown once</p>
              <p className="mt-1 font-mono text-[13px] text-foreground">{temporaryPassword}</p>
            </div>
          ) : null
        }
        onSubmit={async (values) => {
          const result = await createFaculty.mutateAsync(values);
          setTemporaryPassword(result.temporaryPassword);
          toast.success(`${values.fullName} created.`);
        }}
      />
    </div>
  );
}
