"use client";

import { useState } from "react";
import { Plus } from "lucide-react";

import { createStudentRequestSchema } from "@ams/contracts";
import { Button, EmptyState, Input, Pagination, Skeleton, toast } from "@ams/ui";
import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { CreateDialog, type FieldDescriptor } from "@/components/admin/create-dialog";
import {
  useAcademicStructure,
  useAdminStudents,
  useCreateStudent,
} from "@/lib/query/hooks";

/**
 * Student accounts.
 *
 * Search is server-side and debounced by the query key, so typing does not fire a request
 * per keystroke and the browser never holds an unfiltered list. The table is deliberately
 * narrow: this is an index to find one student, and the detail belongs on their record.
 */
export default function AdminStudentsPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [temporaryPassword, setTemporaryPassword] = useState<string | null>(null);

  const query = { page, pageSize: 25, search: search.trim() || undefined };
  const students = useAdminStudents(query);
  const structure = useAcademicStructure();
  const createStudent = useCreateStudent();

  /**
   * The placement selects are fed from the live structure, so a student cannot be created
   * into a programme or section that does not exist. They stay empty until the structure
   * loads, which is why the create button is disabled rather than opening a form whose
   * selects have nothing in them.
   */
  const programmeOptions = (structure.data?.programmes ?? []).map((entry) => ({
    value: entry.id,
    label: `${entry.code} — ${entry.name}`,
  }));
  const batchOptions = (structure.data?.batches ?? []).map((entry) => ({
    value: entry.id,
    label: `${entry.code} — ${entry.name}`,
  }));
  const sectionOptions = (structure.data?.sections ?? []).map((entry) => ({
    value: entry.id,
    label: `${entry.code} — ${entry.name}`,
  }));

  const fields: readonly FieldDescriptor[] = [
    { name: "fullName", label: "Full name", kind: "text", required: true },
    { name: "email", label: "Email address", kind: "email", required: true, help: "Used to sign in" },
    { name: "enrollmentNumber", label: "Enrolment number", kind: "text", required: true },
    { name: "programmeId", label: "Programme", kind: "select", required: true, options: programmeOptions },
    { name: "batchId", label: "Batch", kind: "select", required: true, options: batchOptions },
    { name: "sectionId", label: "Section", kind: "select", required: true, options: sectionOptions },
    { name: "admissionYear", label: "Admission year", kind: "number", required: true },
    { name: "phone", label: "Phone", kind: "tel" },
    { name: "guardianName", label: "Guardian name", kind: "text" },
    { name: "guardianPhone", label: "Guardian phone", kind: "tel" },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Students"
        subtitle="Accounts and placement. Import a CSV to create them in bulk."
        actions={
          <div className="flex items-center gap-2">
            <Input
              type="search"
              placeholder="Search name or enrolment number"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              aria-label="Search students"
              className="w-[240px]"
            />
            <Button
              variant="primary"
              size="sm"
              disabled={programmeOptions.length === 0 || sectionOptions.length === 0}
              onClick={() => {
                setTemporaryPassword(null);
                setCreating(true);
              }}
            >
              <Plus aria-hidden="true" className="mr-1.5 size-3.5" />
              Add student
            </Button>
          </div>
        }
      />

      {students.isPending ? (
        <Skeleton className="h-[360px] w-full rounded-[6px]" />
      ) : students.isError ? (
        <QueryErrorState error={students.error} onRetry={() => void students.refetch()} title="Students could not be loaded" />
      ) : (
        <>
          <div className="overflow-x-auto rounded-[6px] border border-border bg-surface">
            {students.data.data.length === 0 ? (
              <EmptyState title="No students found" explanation={search ? "No account matches that search." : "No student accounts exist yet."} />
            ) : (
              <table className="w-full border-collapse text-[12.5px]">
                <caption className="sr-only">Student accounts</caption>
                <thead>
                  <tr className="border-b border-border bg-surface-raised text-left">
                    {["Enrolment", "Name", "Programme", "Section", "Status", "Email"].map((label) => (
                      <th key={label} scope="col" className="whitespace-nowrap px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {students.data.data.map((student) => (
                    <tr key={student.id}>
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11.5px]">{student.enrollmentNumber}</td>
                      <td className="px-3 py-1.5 text-foreground">{student.fullName}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{student.programme?.name ?? "—"}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{student.section?.name ?? "—"}</td>
                      <td className="px-3 py-1.5 capitalize text-muted-foreground">{student.status}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{student.email ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <Pagination
            page={students.data.pagination.page}
            pageSize={students.data.pagination.pageSize}
            total={students.data.pagination.total}
            totalPages={students.data.pagination.totalPages}
            itemLabel="students"
            onPageChange={setPage}
          />
        </>
      )}

      <CreateDialog
        open={creating}
        onOpenChange={setCreating}
        title="Create student account"
        description="The account, its profile and its placement are created together, so a student cannot exist without a section."
        schema={createStudentRequestSchema}
        fields={fields}
        submitLabel="Create student"
        defaultValues={{ admissionYear: new Date().getFullYear(), requirePasswordChange: true }}
        notice={
          temporaryPassword ? (
            <div className="rounded-[4px] border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/8 px-3 py-2">
              <p className="text-[12px] font-medium text-foreground">Temporary password — shown once</p>
              <p className="mt-1 font-mono text-[13px] text-foreground">{temporaryPassword}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Give this to the student. It cannot be retrieved again.
              </p>
            </div>
          ) : null
        }
        onSubmit={async (values) => {
          const result = await createStudent.mutateAsync(values);
          setTemporaryPassword(result.temporaryPassword);
          toast.success(`${values.fullName} created.`);
        }}
      />
    </div>
  );
}
