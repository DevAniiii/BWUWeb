"use client";

import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { updateOwnProfileRequestSchema } from "@ams/contracts";
import { Button, Field, Input, Skeleton } from "@ams/ui";

import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { useAccount, useUpdateProfile } from "@/lib/query/hooks";
import { toast } from "@/lib/query/hooks";
import { formatDate } from "@/lib/format";

/**
 * Academic profile.
 *
 * ## What is editable, and what is not
 *
 * Contact details are the student's to change. Academic placement — programme, batch,
 * section, enrolment number, admission year — is owned by the registrar, and the API
 * rejects any attempt to change it regardless of what this page renders. It is shown as
 * read-only values with a note saying who owns them, because a disabled input with no
 * explanation reads as a bug.
 *
 * ## Unsaved changes
 *
 * `isDirty` drives both the save button's enabled state and a before-unload warning, so a
 * student cannot lose a half-typed guardian phone number to a stray back-navigation.
 */
type FormValues = z.input<typeof updateOwnProfileRequestSchema>;

export default function ProfilePage() {
  const account = useAccount();
  const update = useUpdateProfile();
  const [savedAt, setSavedAt] = useState<number | null>(null);

  const form = useForm<FormValues, unknown, Record<string, unknown>>({
    resolver: zodResolver(updateOwnProfileRequestSchema),
    defaultValues: { phone: "", guardianName: "", guardianPhone: "" },
  });

  const student = account.data?.student ?? null;
  const faculty = account.data?.faculty ?? null;

  // Hydrate the form once the account arrives. `reset` rather than `setValue` so the
  // dirty state is measured against the server's values, not the empty defaults.
  useEffect(() => {
    if (!account.data) return;
    form.reset({
      phone: student?.phone ?? faculty?.phone ?? "",
      guardianName: student?.guardianName ?? "",
      guardianPhone: student?.guardianPhone ?? "",
    });
  }, [account.data, form, student, faculty]);

  useEffect(() => {
    if (!form.formState.isDirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [form.formState.isDirty]);

  if (account.isPending) return <Skeleton className="h-[320px] w-full rounded-[6px]" />;
  if (account.isError) {
    return (
      <QueryErrorState error={account.error} onRetry={() => void account.refetch()} title="Your profile could not be loaded" />
    );
  }

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await update.mutateAsync(values);
      toast.success("Your profile has been updated.");
      setSavedAt(Date.now());
    } catch {
      // The global mutation handler raises the message; nothing to add here except
      // leaving the form dirty so the user's input is not lost.
    }
  });

  const readOnly: ReadonlyArray<{ label: string; value: string | null }> = [
    { label: "Enrolment number", value: student?.enrollmentNumber ?? faculty?.employeeCode ?? null },
    { label: "Programme", value: student?.programme?.name ?? null },
    { label: "Batch", value: student?.batch?.name ?? null },
    { label: "Section", value: student?.section?.name ?? null },
    { label: "Department", value: faculty?.department?.name ?? null },
    { label: "Admission year", value: student?.admissionYear ? String(student.admissionYear) : null },
    { label: "Date of birth", value: student?.dateOfBirth ? formatDate(student.dateOfBirth) : null },
    { label: "Designation", value: faculty?.designation ?? null },
  ].filter((entry) => entry.value !== null);

  return (
    <div className="space-y-6">
      <PageHeader title="Profile" subtitle="Your academic record and contact details." />

      <section aria-labelledby="placement-heading" className="rounded-[6px] border border-border bg-surface">
        <div className="border-b border-border px-4 py-3">
          <h2 id="placement-heading" className="text-[13px] font-medium text-foreground">
            Academic placement
          </h2>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
            Maintained by the registrar. Contact the academic office if any of this is wrong.
          </p>
        </div>
        <dl className="grid gap-x-6 gap-y-3 px-4 py-3 sm:grid-cols-2">
          {readOnly.map((entry) => (
            <div key={entry.label}>
              <dt className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                {entry.label}
              </dt>
              <dd className="mt-0.5 font-mono text-[12.5px] text-foreground">{entry.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="contact-heading" className="rounded-[6px] border border-border bg-surface">
        <div className="border-b border-border px-4 py-3">
          <h2 id="contact-heading" className="text-[13px] font-medium text-foreground">
            Contact details
          </h2>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
            You can change these yourself. Your institutional email is managed by the academic office.
          </p>
        </div>

        <form method="post" action="/profile" onSubmit={onSubmit} noValidate className="space-y-4 px-4 py-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Phone" id="phone">
              <Input type="tel" autoComplete="tel" {...form.register("phone")} />
            </Field>
            <Field label="Guardian name" id="guardianName">
              <Input autoComplete="name" {...form.register("guardianName")} />
            </Field>
            <Field label="Guardian phone" id="guardianPhone">
              <Input type="tel" {...form.register("guardianPhone")} />
            </Field>
          </div>

          <div className="flex items-center gap-3">
            <Button type="submit" variant="primary" size="sm" loading={update.isPending} disabled={!form.formState.isDirty || update.isPending}>
              Save changes
            </Button>
            {form.formState.isDirty ? (
              <span className="text-[11.5px] text-muted-foreground">Unsaved changes</span>
            ) : savedAt ? (
              <span className="text-[11.5px] text-muted-foreground">Saved</span>
            ) : null}
            {form.formState.isDirty ? (
              <button
                type="button"
                onClick={() => form.reset()}
                className="focus-ring rounded-[3px] text-[11.5px] text-muted-foreground hover:text-foreground hover:underline"
              >
                Discard
              </button>
            ) : null}
          </div>
        </form>
      </section>
    </div>
  );
}
