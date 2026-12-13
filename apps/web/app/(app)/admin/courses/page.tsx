"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { useQuery } from "@tanstack/react-query";

import { createCourseRequestSchema } from "@ams/contracts";
import { Button, EmptyState, Skeleton, toast } from "@ams/ui";

import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { CreateDialog, type FieldDescriptor } from "@/components/admin/create-dialog";
import { coursesApi } from "@/lib/api/endpoints";
import { useAcademicStructure, useCreateCourse } from "@/lib/query/hooks";

/**
 * The course catalogue.
 *
 * Course *definitions* only — a reusable subject. What is taught this term lives on the
 * offerings screen, and keeping the two visually distinct is what stops an administrator
 * confusing "we offer CSE201" with "CSE201 runs this term for section A".
 */
export default function AdminCoursesPage() {
  const [creating, setCreating] = useState(false);
  const courses = useQuery({
    queryKey: ["admin", "courses"],
    queryFn: () => coursesApi.list({ pageSize: 200 }),
  });
  const structure = useAcademicStructure();
  const createCourse = useCreateCourse();

  const departmentOptions = (structure.data?.departments ?? []).map((entry) => ({
    value: entry.id,
    label: `${entry.code} — ${entry.name}`,
  }));

  const fields: readonly FieldDescriptor[] = [
    { name: "code", label: "Course code", kind: "text", required: true, help: "e.g. CSE201" },
    { name: "title", label: "Title", kind: "text", required: true },
    { name: "departmentId", label: "Department", kind: "select", required: true, options: departmentOptions },
    { name: "credits", label: "Credits", kind: "number", required: true },
    {
      name: "courseType",
      label: "Type",
      kind: "select",
      required: true,
      options: [
        { value: "theory", label: "Theory" },
        { value: "practical", label: "Practical" },
        { value: "tutorial", label: "Tutorial" },
        { value: "project", label: "Project" },
      ],
    },
    { name: "description", label: "Description", kind: "text" },
  ];

  if (courses.isPending) return <Skeleton className="h-[340px] w-full rounded-[6px]" />;
  if (courses.isError) {
    return <QueryErrorState error={courses.error} onRetry={() => void courses.refetch()} title="The course catalogue could not be loaded" />;
  }

  const rows = courses.data.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Courses"
        subtitle="Reusable subject definitions. Offerings reference these."
        meta={<span>{courses.data.pagination.total} courses</span>}
        actions={
          <Button
            variant="primary"
            size="sm"
            disabled={departmentOptions.length === 0}
            onClick={() => setCreating(true)}
          >
            <Plus aria-hidden="true" className="mr-1.5 size-3.5" />
            Add course
          </Button>
        }
      />

      <div className="overflow-x-auto rounded-[6px] border border-border bg-surface">
        {rows.length === 0 ? (
          <EmptyState title="No courses" explanation="Add a course definition before creating an offering." />
        ) : (
          <table className="w-full border-collapse text-[12.5px]">
            <caption className="sr-only">Course catalogue</caption>
            <thead>
              <tr className="border-b border-border bg-surface-raised text-left">
                {["Code", "Title", "Department", "Credits", "Type", "Status"].map((label) => (
                  <th key={label} scope="col" className="whitespace-nowrap px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((course) => (
                <tr key={course.id}>
                  <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11.5px]">{course.code}</td>
                  <td className="px-3 py-1.5 text-foreground">{course.title}</td>
                  <td className="px-3 py-1.5 text-muted-foreground">{course.department?.name ?? "—"}</td>
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums">{course.credits}</td>
                  <td className="px-3 py-1.5 capitalize text-muted-foreground">{course.courseType}</td>
                  <td className="px-3 py-1.5 capitalize text-muted-foreground">{course.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <CreateDialog
        open={creating}
        onOpenChange={setCreating}
        title="Add course"
        description="A course definition is a reusable subject. An offering references it for a specific term and section."
        schema={createCourseRequestSchema}
        fields={fields}
        submitLabel="Add course"
        defaultValues={{ credits: 4, courseType: "theory" }}
        onSubmit={async (values) => {
          await createCourse.mutateAsync(values);
          toast.success(`Course ${values.code} added to the catalogue.`);
        }}
      />
    </div>
  );
}
