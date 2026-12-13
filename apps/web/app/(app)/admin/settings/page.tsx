"use client";

import { Skeleton } from "@ams/ui";
import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { useInstitutionalSettings } from "@/lib/query/hooks";
import { formatDateTime } from "@/lib/format";

/**
 * Institutional settings, read-only in this build.
 *
 * The values are shown as a definition list rather than an editable form because editing
 * attendance policy or the assessment scheme changes what every student sees, and this
 * screen has not been through the change-confirmation and audit review that such a control
 * needs. The API endpoints exist and are audited; presenting an edit form that the API
 * would reject for a missing reason field would be worse than not offering it.
 *
 * This limitation is recorded in `docs/KNOWN-LIMITATIONS.md`.
 */
export default function AdminSettingsPage() {
  const settings = useInstitutionalSettings();

  if (settings.isPending) return <Skeleton className="h-[360px] w-full rounded-[6px]" />;
  if (settings.isError) {
    return <QueryErrorState error={settings.error} onRetry={() => void settings.refetch()} title="Settings could not be loaded" />;
  }

  const data = settings.data;

  const groups = [
    {
      title: "Institution",
      entries: [
        ["Name", data.institution.name],
        ["Short name", data.institution.shortName],
        ["Timezone", data.institution.timezone],
        ["Locale", data.institution.locale],
        ["Academic year starts", `Month ${data.institution.academicCalendarStartMonth}`],
        ["Contact email", data.institution.contactEmail ?? "—"],
      ] as const,
    },
    {
      title: "Session security",
      entries: [
        ["Idle timeout", `${data.security.idleTimeoutMinutes} minutes`],
        ["Absolute lifetime", `${data.security.absoluteTimeoutHours} hours`],
        ["Remember-me lifetime", `${data.security.rememberMeTimeoutDays} days`],
        ["Failed attempts before lockout", String(data.security.maxFailedLoginAttempts)],
        ["Lockout duration", `${data.security.lockoutMinutes} minutes`],
        ["Rotate session on privilege change", data.security.rotateSessionOnPrivilegeChange ? "Yes" : "No"],
      ] as const,
    },
    {
      title: "Retention",
      entries: [
        ["Audit log", `${data.retention.auditLogRetentionDays} days`],
        ["Background jobs", `${data.retention.jobRetentionDays} days`],
        ["Notifications", `${data.retention.notificationRetentionDays} days`],
        ["Idempotency records", `${data.retention.idempotencyRetentionHours} hours`],
      ] as const,
    },
    {
      title: "Role permissions",
      entries: [
        ["Student", `${data.permissions.student.length} permissions`],
        ["Faculty", `${data.permissions.faculty.length} permissions`],
        ["Administrator", `${data.permissions.admin.length} permissions`],
      ] as const,
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Institutional settings"
        subtitle="Configuration that governs attendance, sessions and retention."
        meta={<span>Last updated {formatDateTime(data.updatedAt)}</span>}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        {groups.map((group) => (
          <section key={group.title} className="rounded-[6px] border border-border bg-surface">
            <h2 className="border-b border-border px-4 py-2 text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
              {group.title}
            </h2>
            <dl className="divide-y divide-border/60">
              {group.entries.map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-3 px-4 py-1.5">
                  <dt className="text-[12px] text-muted-foreground">{label}</dt>
                  <dd className="text-right font-mono text-[12px] text-foreground">{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>

      <p className="text-[11.5px] leading-relaxed text-muted-foreground">
        These values are maintained through the settings API, which records every change in
        the audit trail with a field-level diff. Editing is deliberately not offered on this
        screen yet; see the known limitations.
      </p>
    </div>
  );
}
