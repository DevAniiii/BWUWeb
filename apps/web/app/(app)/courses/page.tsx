"use client";

import Link from "next/link";

import { EmptyState, Skeleton, Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@ams/ui";

import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { useEnrolledOfferings } from "@/lib/query/hooks";

/**
 * The student's enrolled subjects for the current term.
 *
 * A table rather than cards: five columns of short values (code, title, credits, section,
 * instructors) read far faster as rows, and a grid of cards would make comparing credits
 * across subjects impossible without counting.
 */
export default function CoursesPage() {
  const offerings = useEnrolledOfferings();

  if (offerings.isPending) return <Skeleton className="h-[240px] w-full rounded-[6px]" />;
  if (offerings.isError) {
    return (
      <QueryErrorState
        error={offerings.error}
        onRetry={() => void offerings.refetch()}
        title="Your subjects could not be loaded"
      />
    );
  }

  const rows = offerings.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Courses"
        subtitle="The course offerings you are enrolled on this term."
        meta={rows.length > 0 ? <span>{rows.length} subjects</span> : null}
      />

      <div className="rounded-[6px] border border-border bg-surface">
        {rows.length === 0 ? (
          <EmptyState
            title="No enrolments this term"
            explanation="You are not enrolled on any course offering for the current term. Contact the academic office if this looks wrong."
          />
        ) : (
          <Table density="compact">
            <TableCaption className="sr-only">Your enrolled subjects this term</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead>
                <TableHead>Subject</TableHead>
                <TableHead numeric>Credits</TableHead>
                <TableHead>Section</TableHead>
                <TableHead>Instructors</TableHead>
                <TableHead>Attendance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((offering) => (
                <TableRow key={offering.id}>
                  <TableCell className="font-mono text-[12px]">{offering.course?.code ?? "—"}</TableCell>
                  <TableCell className="text-foreground">{offering.courseTitle}</TableCell>
                  <TableCell numeric>{offering.credits}</TableCell>
                  <TableCell className="text-muted-foreground">{offering.section?.name ?? "—"}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {offering.instructors.length > 0
                      ? offering.instructors.map((instructor) => instructor.faculty.name).join(", ")
                      : "Not assigned"}
                  </TableCell>
                  <TableCell>
                    <Link
                      href={`/attendance?offering=${offering.id}`}
                      className="focus-ring rounded-[2px] text-[12px] text-accent hover:underline"
                    >
                      View attendance
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
}
