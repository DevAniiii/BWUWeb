"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";

import { loginRequestSchema, type LoginRequest } from "@ams/contracts";
import type { z } from "zod";

/** The form owns the *input* shape; the submit handler receives the parsed output. */
type LoginFormValues = z.input<typeof loginRequestSchema>;
import { Button, Field, Input } from "@ams/ui";

import { ApiError } from "@/lib/api/client";
import { useLogin } from "@/lib/query/hooks";

/**
 * Sign-in.
 *
 * ## Why this page has no marketing panel
 *
 * It is the front door of an institutional system that a student opens to check
 * whether they are about to lose eligibility. A hero image and a value proposition
 * would be in the way. The page is a narrow form on a neutral background with the
 * institution's name above it — the same restraint a payroll portal or a bank's
 * business banking login applies, for the same reason.
 *
 * ## Error handling is the interesting part
 *
 * `INVALID_CREDENTIALS` is deliberately vague — the API returns the same message for
 * "no such account" and "wrong password", and this page must not defeat that by
 * distinguishing them in the UI. But the *other* failures are actionable and are
 * handled individually:
 *
 *  - `ACCOUNT_LOCKED` carries `retryAfterSeconds`, so the user is told how long to wait
 *    instead of retrying into a longer lockout.
 *  - `ACCOUNT_SUSPENDED` and `ACCOUNT_NOT_ACTIVE` explain that the credentials may be
 *    correct but the account cannot sign in, and what to do about it.
 *  - `RATE_LIMITED` shows the same countdown, because the honest answer is "wait".
 *
 * Field-level errors from the API (`error.issues`) are mapped back onto the controls
 * rather than shown as a banner, so a validation failure points at the field that
 * caused it.
 */

/** Unwraps a thrown value into the pieces this page branches on. */
function describeFailure(error: unknown): {
  message: string;
  fieldErrors: Partial<Record<"identifier" | "password", string>>;
  retryAfterSeconds: number | null;
} {
  if (error instanceof ApiError) {
    const retryAfter = error.details["retryAfterSeconds"];
    const fieldErrors: Partial<Record<"identifier" | "password", string>> = {};
    for (const issue of error.issues) {
      // The API reports the field by its request-body path; only the two fields this
      // form owns can be mapped, and anything else is left to the banner.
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

  /**
   * The intended destination, preserved by the shell when a session expires mid-work.
   * Only an app-relative path is honoured — an absolute URL here would be an
   * open-redirect, and `startsWith("/")` plus a `//` check is what prevents it.
   */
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
      // The role decides which portal the account lands in. Sending an administrator to
      // the student dashboard would look like a permissions failure.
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

        {/*
          `method="post"` is a deliberate fallback. If JavaScript fails to load or
          hydration breaks, the browser performs a native submit — and with the default
          GET that puts the password in the query string, where it is written to browser
          history, reverse-proxy logs and any Referer header. POSTing to the same URL
          keeps the credential in the request body, which is not logged by default.
        */}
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
              // Autofocus is appropriate here: the page exists only to take this input,
              // and it is reachable without a pointer.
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
              // Announced to assistive technology the moment it appears, because the
              // submit button does not move focus on failure.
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