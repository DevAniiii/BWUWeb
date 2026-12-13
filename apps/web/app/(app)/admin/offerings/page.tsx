"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { useQuery } from "@tanstack/react-query";

import { createCourseOfferingRequestSchema } from "@ams/contracts";
import { Button, EmptyState, Pagination, Skeleton, toast } from "@ams/ui";

import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { CreateDialog, type FieldDescriptor } from "@/components/admin/create-dialog";
import { coursesApi } from "@/lib/api/endpoints";
import { useAcademicStructure, useCreateOffering } from "@/lib/query/hooks";

/**
 * Course offerings.
 *
 * This is the join that everything transactional hangs off: a subject, a term, a section
 * and its instructors. Showing the instructor count and the roster size is what makes an
 * offering reviewable at a glance — an offering with no instructor cannot be marked, and an
 * offering with no students cannot be assessed.
 */
export default function AdminOfferingsPage() {
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);

  const offerings = useQuery({
    queryKey: ["admin", "offerings", page],
    queryFn: () => coursesApi.listOfferings({ page, pageSize: 25 }),
    placeholderData: (previous) => previous,
  });
  const structure = useAcademicStructure();
  const createOffering = useCreateOffering();

  /**
   * An offering needs a course, a term and a section. The section carries its programme and
   * batch, which the API derives server-side — the form therefore asks for the three things
   * an administrator actually chooses and nothing redundant.
   */
  const courseQuery = useQuery({
    queryKey: ["admin", "courses", "for-offering"],
    queryFn: () => coursesApi.list({ pageSize: 200 }),
  });

  const courseOptions = (courseQuery.data?.data ?? []).map((course) => ({
    value: course.id,
    label: `${course.code} — ${course.title}`,
  }));
  const termOptions = (structure.data?.academicTerms ?? []).map((term) => ({
    value: term.id,
    label: `${term.code} — ${term.name}`,
  }));
  const sectionOptions = (structure.data?.sections ?? []).map((section) => ({
    value: section.id,
    label: `${section.code} — ${section.name}`,
  }));

  const fields: readonly FieldDescriptor[] = [
    { name: "courseId", label: "Course", kind: "select", required: true, options: courseOptions },
    { name: "termId", label: "Academic term", kind: "select", required: true, options: termOptions },
    { name: "sectionId", label: "Section", kind: "select", required: true, options: sectionOptions },
    {
      name: "mode",
      label: "Mode",
      kind: "select",
      required: true,
      options: [
        { value: "lecture", label: "Lecture" },
        { value: "lab", label: "Laboratory" },
        { value: "tutorial", label: "Tutorial" },
        { value: "project", label: "Project" },
      ],
    },
    { name: "credits", label: "Credits", kind: "number", help: "Defaults to the course's credits" },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Course offerings"
        subtitle="A subject taught to a section in a term, with its instructors."
        actions={
          <Button
            variant="primary"
            size="sm"
            disabled={courseOptions.length === 0 || termOptions.length === 0 || sectionOptions.length === 0}
            onClick={() => setCreating(true)}
          >
            <Plus aria-hidden="true" className="mr-1.5 size-3.5" />
            Add offering
          </Button>
        }
      />

      {offerings.isPending ? (
        <Skeleton className="h-[360px] w-full rounded-[6px]" />
      ) : offerings.isError ? (
        <QueryErrorState error={offerings.error} onRetry={() => void offerings.refetch()} title="Offerings could not be loaded" />
      ) : (
        <>
          <div className="overflow-x-auto rounded-[6px] border border-border bg-surface">
            {offerings.data.data.length === 0 ? (
              <EmptyState title="No offerings" explanation="Create an offering for the current term." />
            ) : (
              <table className="w-full border-collapse text-[12.5px]">
                <caption className="sr-only">Course offerings</caption>
                <thead>
                  <tr className="border-b border-border bg-surface-raised text-left">
                    {["Course", "Title", "Section", "Term", "Mode", "Instructors", "Students"].map((label) => (
                      <th key={label} scope="col" className="whitespace-nowrap px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {offerings.data.data.map((offering) => (
                    <tr key={offering.id}>
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11.5px]">{offering.course?.code ?? "—"}</td>
                      <td className="px-3 py-1.5 text-foreground">{offering.courseTitle}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{offering.section?.name ?? "—"}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{offering.term?.name ?? "—"}</td>
                      <td className="px-3 py-1.5 capitalize text-muted-foreground">{offering.mode}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">
                        {offering.instructors.length === 0
                          ? <span className="text-[var(--status-warning)]">Unassigned</span>
                          : offering.instructors.map((i) => i.faculty.name).join(", ")}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{offering.enrolledCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <Pagination
            page={offerings.data.pagination.page}
            pageSize={offerings.data.pagination.pageSize}
            total={offerings.data.pagination.total}
            totalPages={offerings.data.pagination.totalPages}
            itemLabel="offerings"
            onPageChange={setPage}
          />
        </>
      )}

      <CreateDialog
        open={creating}
        onOpenChange={setCreating}
        title="Create course offering"
        description="Attendance and marks always reference an offering, not the course definition. Assign an instructor afterwards."
        schema={createCourseOfferingRequestSchema}
        fields={fields}
        submitLabel="Create offering"
        defaultValues={{ mode: "lecture" }}
        onSubmit={async (values) => {
          await createOffering.mutateAsync(values);
          toast.success("Offering created. Assign an instructor so it can be marked.");
        }}
      />
    </div>
  );
}
