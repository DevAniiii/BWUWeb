"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { PASSWORD_MIN_LENGTH, changePasswordRequestSchema } from "@ams/contracts";
import { Button, Field, Input } from "@ams/ui";

import { useChangePassword } from "@/lib/query/hooks";

/**
 * Forced password change.
 *
 * Reached when `mustChangePassword` is set — an account created by an administrator or by
 * a bulk import, holding a temporary password that was transmitted out of band. The layout
 * redirects here and every other page is inaccessible until this succeeds; the API enforces
 * the same rule, so this is a usability affordance rather than the boundary.
 */
type PasswordValues = z.input<typeof changePasswordRequestSchema>;

export default function ChangePasswordPage() {
  const router = useRouter();
  const changePassword = useChangePassword();
  const [failure, setFailure] = useState<string | null>(null);

  const form = useForm<PasswordValues, unknown, { currentPassword: string; newPassword: string }>({
    resolver: zodResolver(changePasswordRequestSchema),
    defaultValues: { currentPassword: "", newPassword: "" },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      await changePassword.mutateAsync(values);
      router.replace("/dashboard");
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "The password could not be changed.");
    }
  });

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-12">
      <div className="w-full max-w-[400px]">
        <h1 className="text-[20px] font-semibold tracking-tight text-foreground">Choose a new password</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Your account is using a temporary password. Set your own before continuing — at
          least {PASSWORD_MIN_LENGTH} characters, with an uppercase letter, a lowercase letter
          and a digit.
        </p>

        <form method="post" action="/change-password" onSubmit={onSubmit} noValidate className="mt-6 space-y-4">
          <Field label="Temporary password" id="currentPassword" required error={form.formState.errors.currentPassword?.message}>
            <Input type="password" autoComplete="current-password" autoFocus {...form.register("currentPassword")} />
          </Field>
          <Field label="New password" id="newPassword" required error={form.formState.errors.newPassword?.message}>
            <Input type="password" autoComplete="new-password" {...form.register("newPassword")} />
          </Field>

          {failure ? (
            <p role="alert" className="rounded-[4px] border border-[var(--status-short)]/35 bg-[var(--status-short)]/8 px-3 py-2 text-[13px]">
              {failure}
            </p>
          ) : null}

          <Button type="submit" variant="primary" className="w-full" loading={changePassword.isPending}>
            Set password and continue
          </Button>
        </form>
      </div>
    </main>
  );
}
