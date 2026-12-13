"use client";

import { useState, type ReactNode } from "react";
import { useForm, type FieldValues, type Path } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";

import { Button, Field, Input, Select, AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@ams/ui";


export type FieldKind = "text" | "number" | "date" | "select" | "email" | "tel" | "password";

export interface FieldDescriptor {
  readonly name: string;
  readonly label: string;
  readonly kind: FieldKind;
  readonly required?: boolean;
  readonly placeholder?: string;
  readonly help?: string;
  readonly options?: ReadonlyArray<{ value: string; label: string }>;
  readonly showWhen?: (values: Record<string, unknown>) => boolean;
}

export interface CreateDialogProps<TSchema extends z.ZodObject<z.ZodRawShape>> {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description?: string;
  readonly schema: TSchema;
  readonly fields: readonly FieldDescriptor[];
  readonly defaultValues?: Partial<z.input<TSchema>>;
  readonly submitLabel: string;
  readonly onSubmit: (values: z.output<TSchema>) => Promise<void>;
  readonly notice?: ReactNode;
}

export function CreateDialog<TSchema extends z.ZodObject<z.ZodRawShape>>({
  open,
  onOpenChange,
  title,
  description,
  schema,
  fields,
  defaultValues,
  submitLabel,
  onSubmit,
  notice,
}: CreateDialogProps<TSchema>) {
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  type Values = z.input<TSchema>;

  const form = useForm<Values, unknown, z.output<TSchema>>({
    resolver: zodResolver(schema),
    defaultValues: (defaultValues ?? {}) as never,
    mode: "onSubmit",
  });

  const errors = form.formState.errors as Record<string, { message?: string } | undefined>;
  const watchAll = form.watch() as Record<string, unknown>;

  const handleSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    setSubmitting(true);
    try {
      await onSubmit(values);
      form.reset();
      onOpenChange(false);
    } catch (error) {
      const described = describe(error);
      setFormError(described.message);
      for (const issue of described.issues) {
        if (issue.path) {
          form.setError(issue.path as Path<Values>, { message: issue.message });
        }
      }
    } finally {
      setSubmitting(false);
    }
  });

  const visible = fields.filter((field) => !field.showWhen || field.showWhen(watchAll));

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-w-[520px]">
        <AlertDialogTitle>{title}</AlertDialogTitle>
        {description ? <AlertDialogDescription>{description}</AlertDialogDescription> : null}

        <form
          method="post"
          action="#"
          onSubmit={handleSubmit}
          noValidate
          className="mt-4 space-y-3"
        >
          {visible.map((field) => {
            const fieldError = errors[field.name]?.message;
            return (
              <Field
                key={field.name}
                id={field.name}
                label={field.label}
                required={field.required}
                description={field.help}
                error={fieldError}
              >
                {field.kind === "select" ? (
                  <Select
                    id={field.name}
                    aria-label={field.label}
                    value={(watchAll[field.name] as string | undefined) ?? ""}
                    onValueChange={(value: string) => form.setValue(field.name as Path<Values>, value as never, { shouldValidate: true })}
                    options={[{ value: "", label: "Select…" }, ...(field.options ?? [])]}
                  />
                ) : (
                  <Input
                    type={
                      field.kind === "number"
                        ? "number"
                        : field.kind === "date"
                          ? "date"
                          : field.kind === "password"
                            ? "password"
                            : field.kind === "email"
                              ? "email"
                              : field.kind === "tel"
                                ? "tel"
                                : "text"
                    }
                    placeholder={field.placeholder}
                    aria-invalid={fieldError ? true : undefined}
                    {...form.register(field.name as Path<Values>)}
                  />
                )}
              </Field>
            );
          })}

          {notice}

          {formError ? (
            <p
              role="alert"
              className="rounded-[4px] border border-[var(--status-short)]/35 bg-[var(--status-short)]/8 px-3 py-2 text-[12.5px] leading-relaxed"
            >
              {formError}
            </p>
          ) : null}

          <div className="mt-4 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button variant="ghost" size="sm" type="button">
                Cancel
              </Button>
            </AlertDialogCancel>
            <Button type="submit" variant="primary" size="sm" loading={submitting}>
              {submitLabel}
            </Button>
          </div>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function describe(error: unknown): {
  message: string;
  issues: ReadonlyArray<{ path: string; message: string }>;
} {
  const candidate = error as {
    message?: string;
    issues?: ReadonlyArray<{ path: string; message: string }>;
    name?: string;
  };
  if (candidate?.issues && candidate.issues.length > 0) {
    return {
      message: candidate.message ?? "Some values are not valid",
      issues: candidate.issues,
    };
  }
  if (typeof candidate?.message === "string") {
    return { message: candidate.message, issues: [] };
  }
  return { message: "The record could not be created. Try again.", issues: [] };
}

export type { FieldValues };