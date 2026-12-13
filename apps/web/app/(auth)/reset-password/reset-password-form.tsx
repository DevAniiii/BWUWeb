"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { PASSWORD_MIN_LENGTH, resetPasswordRequestSchema } from "@ams/contracts";
import { Button, Field, Input } from "@ams/ui";

import { ApiError } from "@/lib/api/client";
import { useResetPassword } from "@/lib/query/hooks";

/**
 * Set a new password from a reset link.
 *
 * The token arrives in the query string because that is how a link works. It is sent in
 * the request body and never re-rendered into the page.
 */
type FormValues = z.input<typeof resetPasswordRequestSchema>;

export function ResetPasswordForm() {
  const router = useRouter();
  const token = useSearchParams().get("token") ?? "";
  const reset = useResetPassword();
  const [failure, setFailure] = useState<string | null>(null);

  const form = useForm<FormValues, unknown, { token: string; newPassword: string }>({
    resolver: zodResolver(resetPasswordRequestSchema),
    defaultValues: { token, newPassword: "" },
  });

  if (!token) {
    return (
      <main className="flex min-h-dvh items-center justify-center px-4">
        <div className="w-full max-w-[380px]">
          <h1 className="text-[20px] font-semibold tracking-tight text-foreground">
            This link is incomplete
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            The reset link is missing its token. Request a new one from the sign-in page.
          </p>
          <Link href="/forgot-password" className="focus-ring mt-4 inline-block text-[13px] text-accent hover:underline">
            Request a new link
          </Link>
        </div>
      </main>
    );
  }

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      await reset.mutateAsync({ ...values, token });
      router.replace("/sign-in");
    } catch (error) {
      setFailure(error instanceof ApiError ? error.message : "The password could not be changed.");
    }
  });

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-12">
      <div className="w-full max-w-[380px]">
        <h1 className="text-[20px] font-semibold tracking-tight text-foreground">Set a new password</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          At least {PASSWORD_MIN_LENGTH} characters, with an uppercase letter, a lowercase
          letter and a digit.
        </p>

        <form method="post" action="/reset-password" onSubmit={onSubmit} noValidate className="mt-6 space-y-4">
          <Field label="New password" id="newPassword" error={form.formState.errors.newPassword?.message} required>
            <Input type="password" autoComplete="new-password" autoFocus {...form.register("newPassword")} />
          </Field>

          {failure ? (
            <p role="alert" className="rounded-[4px] border border-[var(--status-short)]/35 bg-[var(--status-short)]/8 px-3 py-2 text-[13px]">
              {failure}
            </p>
          ) : null}

          <Button type="submit" variant="primary" className="w-full" loading={reset.isPending}>
            Change password
          </Button>
        </form>
      </div>
    </main>
  );
}
