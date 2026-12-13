"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";

import { loginRequestSchema, type LoginRequest } from "@ams/contracts";
import type { z } from "zod";

type LoginFormValues = z.input<typeof loginRequestSchema>;
import { Button, Field, Input } from "@ams/ui";

import { ApiError } from "@/lib/api/client";
import { useLogin } from "@/lib/query/hooks";


function describeFailure(error: unknown): {
  message: string;
  fieldErrors: Partial<Record<"identifier" | "password", string>>;
  retryAfterSeconds: number | null;
} {
  if (error instanceof ApiError) {
    const retryAfter = error.details["retryAfterSeconds"];
    const fieldErrors: Partial<Record<"identifier" | "password", string>> = {};
    for (const issue of error.issues) {
      if (issue.path === "identifier" || issue.path === "password") {
        fieldErrors[issue.path] = issue.message;
      }
    }
    return {
      message: error.message,
      fieldErrors,
      retryAfterSeconds: typeof retryAfter === "number" ? retryAfter : null,
    };
  }
  return {
    message: "The server could not be reached. Check your connection and try again.",
    fieldErrors: {},
    retryAfterSeconds: null,
  };
}

export function SignInForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const login = useLogin();
  const [failure, setFailure] = useState<ReturnType<typeof describeFailure> | null>(null);

  const rawNext = searchParams.get("next");
  const destination = rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/dashboard";

  const form = useForm<LoginFormValues, unknown, LoginRequest>({
    resolver: zodResolver(loginRequestSchema),
    defaultValues: { identifier: "", password: "", rememberMe: false },
    mode: "onSubmit",
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      const session = await login.mutateAsync(values);
      form.reset();
      const target =
        rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//")
          ? destination
          : session.user.primaryRole === "admin"
            ? "/admin"
            : session.user.primaryRole === "faculty"
              ? "/faculty"
              : "/dashboard";
      router.replace(target);
    } catch (error) {
      const described = describeFailure(error);
      setFailure(described);
      for (const [field, message] of Object.entries(described.fieldErrors)) {
        form.setError(field as keyof LoginFormValues, { message });
      }
    }
  });

  const busy = login.isPending;

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-12">
      <div className="w-full max-w-[380px]">
        <header className="mb-7">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
            Academic Management System
          </p>
          <h1 className="mt-2 text-[20px] font-semibold leading-tight tracking-tight text-foreground">
            Sign in
          </h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Use your institutional email address or your enrolment number.
          </p>
        </header>

        <form
          method="post"
          action="/sign-in"
          onSubmit={onSubmit}
          noValidate
          className="space-y-4"
        >
          <Field
            label="Email or institutional ID"
            id="identifier"
            error={form.formState.errors.identifier?.message}
            required
          >
            <Input
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              aria-invalid={Boolean(form.formState.errors.identifier) || undefined}
              {...form.register("identifier")}
            />
          </Field>

          <Field
            label="Password"
            id="password"
            error={form.formState.errors.password?.message}
            required
          >
            <Input
              type="password"
              autoComplete="current-password"
              aria-invalid={Boolean(form.formState.errors.password) || undefined}
              {...form.register("password")}
            />
          </Field>

          <div className="flex items-center justify-between pt-1">
            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-muted-foreground">
              <input
                type="checkbox"
                className="size-3.5 accent-[var(--accent)]"
                {...form.register("rememberMe")}
              />
              Keep me signed in
            </label>
            <Link
              href="/forgot-password"
              className="text-[13px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            >
              Forgot password
            </Link>
          </div>

          {failure ? (
            <p
              role="alert"
              aria-live="assertive"
              className="rounded-[4px] border border-[var(--status-short)]/35 bg-[var(--status-short)]/8 px-3 py-2 text-[13px] leading-relaxed text-foreground"
            >
              {failure.message}
              {failure.retryAfterSeconds ? (
                <span className="mt-1 block text-muted-foreground">
                  Try again in {formatWait(failure.retryAfterSeconds)}.
                </span>
              ) : null}
            </p>
          ) : null}

          <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </Button>
        </form>

        <p className="mt-6 text-[12px] leading-relaxed text-muted-foreground">
          Accounts are issued by the registrar. If you cannot sign in, contact the academic
          office rather than creating a new account.
        </p>
      </div>
    </main>
  );
}

function formatWait(seconds: number): string {
  if (seconds < 90) return `${Math.max(1, Math.round(seconds))} seconds`;
  return `${Math.ceil(seconds / 60)} minutes`;
}