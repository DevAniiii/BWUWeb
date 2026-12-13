"use client";

import { useState } from "react";
import Link from "next/link";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { PASSWORD_MIN_LENGTH, changePasswordRequestSchema } from "@ams/contracts";
import { Button, Field, Input, Skeleton, toast } from "@ams/ui";

import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import {
  useAccountSessions,
  useChangePassword,
  useRevokeAllSessions,
  useRevokeSession,
  useSession,
} from "@/lib/query/hooks";
import { formatDateTime, formatUserAgent } from "@/lib/format";
import { ThemeToggle } from "@/components/shell/theme-toggle";

/**
 * Account settings.
 *
 * Three things a person needs control over in an institutional system: their password,
 * the devices currently signed in as them, and how the interface looks.
 *
 * The session list is the security-relevant one. Seeing "Chrome on Windows, Kolkata,
 * yesterday" and having a revoke button beside it is what makes an unexpected session
 * actionable, and "sign out everywhere" is offered for the case where the credential is
 * believed compromised.
 */
type PasswordValues = z.input<typeof changePasswordRequestSchema>;

export default function SettingsPage() {
  const session = useSession();
  const sessions = useAccountSessions();
  const changePassword = useChangePassword();
  const revoke = useRevokeSession();
  const revokeAll = useRevokeAllSessions();
  const [failure, setFailure] = useState<string | null>(null);

  const form = useForm<PasswordValues, unknown, { currentPassword: string; newPassword: string }>({
    resolver: zodResolver(changePasswordRequestSchema),
    defaultValues: { currentPassword: "", newPassword: "" },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      await changePassword.mutateAsync(values);
      form.reset();
      toast.success("Password changed. Your other sessions have been signed out.");
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "The password could not be changed.");
    }
  });

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" subtitle="Password, active sessions and appearance." />

      <section aria-labelledby="password-heading" className="rounded-[6px] border border-border bg-surface">
        <div className="border-b border-border px-4 py-3">
          <h2 id="password-heading" className="text-[13px] font-medium text-foreground">Password</h2>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
            At least {PASSWORD_MIN_LENGTH} characters, with an uppercase letter, a lowercase letter and a digit.
            Changing it signs out every other device.
          </p>
        </div>
        <form method="post" action="/settings" onSubmit={onSubmit} noValidate className="space-y-4 px-4 py-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Current password" id="currentPassword" required error={form.formState.errors.currentPassword?.message}>
              <Input type="password" autoComplete="current-password" {...form.register("currentPassword")} />
            </Field>
            <Field label="New password" id="newPassword" required error={form.formState.errors.newPassword?.message}>
              <Input type="password" autoComplete="new-password" {...form.register("newPassword")} />
            </Field>
          </div>
          {failure ? (
            <p role="alert" className="rounded-[4px] border border-[var(--status-short)]/35 bg-[var(--status-short)]/8 px-3 py-2 text-[12.5px]">
              {failure}
            </p>
          ) : null}
          <Button type="submit" variant="primary" size="sm" loading={changePassword.isPending}>
            Change password
          </Button>
        </form>
      </section>

      <section aria-labelledby="sessions-heading" className="rounded-[6px] border border-border bg-surface">
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div>
            <h2 id="sessions-heading" className="text-[13px] font-medium text-foreground">Active sessions</h2>
            <p className="mt-0.5 text-[11.5px] text-muted-foreground">
              Devices currently signed in as you. Revoke anything you do not recognise.
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            loading={revokeAll.isPending}
            onClick={() => revokeAll.mutate()}
          >
            Sign out everywhere
          </Button>
        </div>

        {sessions.isPending ? (
          <div className="p-3"><Skeleton className="h-16 w-full" /></div>
        ) : sessions.isError ? (
          <div className="p-3">
            <QueryErrorState error={sessions.error} onRetry={() => void sessions.refetch()} title="Sessions could not be loaded" />
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {sessions.data.map((entry) => (
              <li key={entry.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0">
                  <span className="block truncate text-[12.5px] text-foreground">
                    {formatUserAgent(entry.userAgent)}
                    {entry.current ? <span className="ml-2 text-[10.5px] text-accent">this device</span> : null}
                  </span>
                  <span className="block text-[11px] text-muted-foreground">
                    {entry.ipAddress ?? "unknown address"} · last active {formatDateTime(entry.lastSeenAt)}
                  </span>
                </span>
                {!entry.current ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={revoke.isPending}
                    onClick={() => revoke.mutate(entry.id)}
                  >
                    Revoke
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="appearance-heading" className="rounded-[6px] border border-border bg-surface">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div>
            <h2 id="appearance-heading" className="text-[13px] font-medium text-foreground">Appearance</h2>
            <p className="mt-0.5 text-[11.5px] text-muted-foreground">
              Light or dark. The choice is remembered on this device.
            </p>
          </div>
          <ThemeToggle />
        </div>
      </section>

      {session.data ? (
        <p className="text-[11px] text-muted-foreground">
          Signed in as <span className="font-mono">{session.data.user.email ?? session.data.user.name}</span> ·{" "}
          <Link href="/profile" className="focus-ring rounded-[2px] text-accent hover:underline">
            View your profile
          </Link>
        </p>
      ) : null}
    </div>
  );
}
