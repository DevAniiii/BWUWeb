"use client";

import { useState } from "react";
import Link from "next/link";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { forgotPasswordRequestSchema } from "@ams/contracts";
import { Button, Field, Input } from "@ams/ui";

import { ApiError } from "@/lib/api/client";
import { useForgotPassword } from "@/lib/query/hooks";

/**
 * Request a password reset.
 *
 * The confirmation is identical whether or not the address exists. The API behaves that
 * way so the endpoint cannot be used to enumerate institutional accounts; a page that
 * said "no account with that address" would undo that with one line of copy.
 */
type FormValues = z.input<typeof forgotPasswordRequestSchema>;

export default function ForgotPasswordPage() {
  const request = useForgotPassword();
  const [sent, setSent] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const form = useForm<FormValues, unknown, { email: string }>({
    resolver: zodResolver(forgotPasswordRequestSchema),
    defaultValues: { email: "" },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      const result = await request.mutateAsync(values);
      setSent(result.message);
    } catch (error) {
      setFailure(
        error instanceof ApiError
          ? error.message
          : "The request could not be sent. Check your connection and try again.",
      );
    }
  });

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-12">
      <div className="w-full max-w-[380px]">
        <h1 className="text-[20px] font-semibold tracking-tight text-foreground">
          Reset your password
        </h1>

        {sent ? (
          <>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{sent}</p>
            <p className="mt-4 text-[12px] leading-relaxed text-muted-foreground">
              The link is valid for 30 minutes and can be used once. If it expires, request
              another.
            </p>
            <Link href="/sign-in" className="focus-ring mt-5 inline-block text-[13px] text-accent hover:underline">
              Back to sign in
            </Link>
          </>
        ) : (
          <>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Enter the address on your account and we will send a single-use reset link.
            </p>
            <form method="post" action="/forgot-password" onSubmit={onSubmit} noValidate className="mt-6 space-y-4">
              <Field label="Email address" id="email" error={form.formState.errors.email?.message} required>
                <Input type="email" autoComplete="username" autoFocus {...form.register("email")} />
              </Field>

              {failure ? (
                <p role="alert" className="rounded-[4px] border border-[var(--status-short)]/35 bg-[var(--status-short)]/8 px-3 py-2 text-[13px]">
                  {failure}
                </p>
              ) : null}

              <Button type="submit" variant="primary" className="w-full" loading={request.isPending}>
                Send reset link
              </Button>
            </form>
            <Link
              href="/sign-in"
              className="focus-ring mt-4 inline-block text-[13px] text-muted-foreground hover:text-foreground hover:underline"
            >
              Back to sign in
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
