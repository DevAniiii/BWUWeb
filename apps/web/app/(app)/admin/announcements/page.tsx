"use client";

import { useMemo, useState } from "react";
import { Megaphone, Send } from "lucide-react";

import type { AnnouncementPriority, BroadcastAudience } from "@ams/contracts";
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  Select,
  Skeleton,
  cn,
  toast,
} from "@ams/ui";

import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import {
  useAcademicStructure,
  useBroadcastPreview,
  useCreateAnnouncement,
  useManageAnnouncements,
  useSendBroadcast,
} from "@/lib/query/hooks";
import { formatDateTime } from "@/lib/format";

/**
 * Institutional communication.
 *
 * ## Two artefacts, one screen
 *
 * A **notification** is a message pushed into an account's feed; it is transient and its
 * job is to make somebody look at something now. An **announcement** is durable published
 * content that somebody reads later, and can be pinned, prioritised and expired.
 *
 * The registrar routinely wants both for the same news, so both forms live here and share
 * one targeting block. Sending only a notification when an announcement was also needed is
 * the common mistake this layout is designed to prevent.
 *
 * ## Targeting by department and by year
 *
 * The two axes a registrar actually uses are *which department* and *which intake year*.
 * A batch is one admission year of one programme, so `department + batch` expresses
 * "the 2023 intake in Computer Science" exactly — which is what "specific year students"
 * means in practice. Sections are offered for the case where a single class must be told
 * something (a lab moved, a test postponed).
 *
 * The recipient count is resolved **server-side** and shown before sending, because a
 * broadcast cannot be recalled. The count is deliberately visible as a number, not as a
 * reassurance: if it says 600 when 30 were intended, that is the moment to notice.
 */

type Mode = "notification" | "announcement";

const AUDIENCE_OPTIONS: ReadonlyArray<{ value: BroadcastAudience; label: string }> = [
  { value: "students", label: "Students" },
  { value: "faculty", label: "Faculty" },
  { value: "everyone", label: "Students and faculty" },
];

export default function AdminAnnouncementsPage() {
  const structure = useAcademicStructure();
  const announcements = useManageAnnouncements({ pageSize: 25, includeDrafts: true });
  const createAnnouncement = useCreateAnnouncement();
  const sendBroadcast = useSendBroadcast();

  const [mode, setMode] = useState<Mode>("notification");

  // Shared targeting.
  const [audience, setAudience] = useState<BroadcastAudience>("students");
  const [departmentId, setDepartmentId] = useState("");
  const [programmeId, setProgrammeId] = useState("");
  const [batchId, setBatchId] = useState("");
  const [sectionId, setSectionId] = useState("");

  // Message.
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  /**
   * Notifications use `low | normal | high`; announcements use `normal | important | urgent`.
   * The control shows the notification vocabulary and the announcement request maps it,
   * because two different triples in one dropdown would be unreadable.
   */
  const [priority, setPriority] = useState<"low" | "normal" | "high">("normal");
  const [pinned, setPinned] = useState(false);
  const [publishNow, setPublishNow] = useState(true);
  const [failure, setFailure] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<string | null>(null);

  const data = structure.data;

  /**
   * The cascading selects are filtered by the level above. Choosing a department narrows
   * the programmes; choosing a programme narrows the batches to that programme's intakes,
   * which is what makes "department + year" a two-click choice rather than a hunt.
   */
  const departmentOptions = useMemo(
    () => (data?.departments ?? []).map((entry) => ({ value: entry.id, label: `${entry.code} — ${entry.name}` })),
    [data],
  );
  const programmeOptions = useMemo(
    () =>
      (data?.programmes ?? [])
        .filter((entry) => !departmentId || entry.department?.id === departmentId)
        .map((entry) => ({ value: entry.id, label: `${entry.code} — ${entry.name}` })),
    [data, departmentId],
  );
  const batchOptions = useMemo(
    () =>
      (data?.batches ?? [])
        .filter((entry) => !programmeId || entry.programme?.id === programmeId)
        .map((entry) => ({ value: entry.id, label: `${entry.admissionYear} intake — ${entry.name}` })),
    [data, programmeId],
  );
  const sectionOptions = useMemo(
    () =>
      (data?.sections ?? [])
        .filter((entry) => !batchId || entry.batch?.id === batchId)
        .map((entry) => ({ value: entry.id, label: `${entry.code} — ${entry.name}` })),
    [data, batchId],
  );

  /**
   * The preview target is `null` until at least one group is chosen, which mirrors the
   * server's rule: a target with no group dimension is refused, so the form never offers
   * to count "everyone".
   */
  const target = useMemo(() => {
    if (!departmentId && !programmeId && !batchId && !sectionId) return null;
    return {
      audience,
      departmentId: departmentId || null,
      programmeId: programmeId || null,
      batchId: batchId || null,
      sectionId: sectionId || null,
      termId: null,
    };
  }, [audience, departmentId, programmeId, batchId, sectionId]);

  const preview = useBroadcastPreview(target);

  const canSend = title.trim().length >= 3 && body.trim().length >= 3 && target !== null;

  const resetMessage = () => {
    setTitle("");
    setBody("");
    setPriority("normal");
    setPinned(false);
  };

  const onSend = async () => {
    setFailure(null);
    setLastResult(null);
    if (!target) {
      setFailure("Choose a department, programme, year or section first.");
      return;
    }
    try {
      if (mode === "notification") {
        const result = await sendBroadcast.mutateAsync({
          target,
          title: title.trim(),
          body: body.trim(),
          priority,
          link: null,
        });
        setLastResult(
          `Sent to ${result.delivered} of ${result.recipients} recipients${
            result.delivered < result.recipients ? " (the rest had already received it)" : ""
          }.`,
        );
      } else {
        /**
         * An announcement's scope is a single record, so the most specific chosen level is
         * used. If a section was chosen the announcement is scoped to it; otherwise to the
         * batch, then the programme, then the department.
         */
        const scope = sectionId
          ? { scopeType: "section" as const, scopeId: sectionId }
          : batchId
            ? { scopeType: "batch" as const, scopeId: batchId }
            : programmeId
              ? { scopeType: "programme" as const, scopeId: programmeId }
              : { scopeType: "department" as const, scopeId: departmentId };

        const created = await createAnnouncement.mutateAsync({
          title: title.trim(),
          body: body.trim(),
          audience:
            audience === "students" ? "students" : audience === "faculty" ? "faculty" : "institution",
          scopeType: scope.scopeType,
          scopeId: scope.scopeId,
          priority: toAnnouncementPriority(priority),
          pinned,
          publish: publishNow,
          expiresAt: null,
        });
        setLastResult(
          publishNow
            ? `Published to ${preview.data?.total ?? 0} people.`
            : "Saved as a draft. Students cannot see it until it is published.",
        );
        void created;
      }
      resetMessage();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "The message could not be sent.");
    }
  };

  if (structure.isPending) return <Skeleton className="h-[420px] w-full rounded-[6px]" />;
  if (structure.isError) {
    return (
      <QueryErrorState
        error={structure.error}
        onRetry={() => void structure.refetch()}
        title="The academic structure could not be loaded"
      />
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Announcements and notifications"
        subtitle="Send academic communication to a department, a programme, an intake year or a single section."
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* ————————————————————————————— compose ————————————————————————————— */}
        <section aria-labelledby="compose-heading" className="rounded-[6px] border border-border bg-surface">
          <div className="flex items-center gap-1 border-b border-border px-3 py-2">
            <h2 id="compose-heading" className="sr-only">
              Compose
            </h2>
            {(
              [
                { value: "notification" as const, label: "Notification", icon: Send },
                { value: "announcement" as const, label: "Announcement", icon: Megaphone },
              ]
            ).map((entry) => (
              <button
                key={entry.value}
                type="button"
                aria-pressed={mode === entry.value}
                onClick={() => setMode(entry.value)}
                className={cn(
                  "focus-ring flex items-center gap-1.5 rounded-[3px] px-2.5 py-1.5 text-[12.5px]",
                  mode === entry.value
                    ? "bg-surface-raised font-medium text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <entry.icon aria-hidden="true" className="size-3.5" />
                {entry.label}
              </button>
            ))}
          </div>

          <div className="space-y-4 px-4 py-4">
            {/* ————— who ————— */}
            <fieldset className="space-y-3">
              <legend className="mb-1 text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                Who receives this
              </legend>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Audience" id="audience">
                  <Select
                    id="audience"
                    value={audience}
                    onValueChange={(value: string) => setAudience(value as BroadcastAudience)}
                    options={AUDIENCE_OPTIONS.map((entry) => ({
                      value: entry.value,
                      label: entry.label,
                    }))}
                  />
                </Field>

                <Field label="Department" id="departmentId" description="Required — a message cannot go to everyone by accident.">
                  <Select
                    id="departmentId"
                    value={departmentId}
                    onValueChange={(value: string) => {
                      setDepartmentId(value);
                      setProgrammeId("");
                      setBatchId("");
                      setSectionId("");
                    }}
                    options={[{ value: "", label: "Any department" }, ...departmentOptions]}
                  />
                </Field>

                <Field label="Programme" id="programmeId">
                  <Select
                    id="programmeId"
                    value={programmeId}
                    onValueChange={(value: string) => {
                      setProgrammeId(value);
                      setBatchId("");
                      setSectionId("");
                    }}
                    options={[{ value: "", label: "All programmes" }, ...programmeOptions]}
                  />
                </Field>

                <Field label="Year / intake" id="batchId" description="The admission year cohort.">
                  <Select
                    id="batchId"
                    value={batchId}
                    onValueChange={(value: string) => {
                      setBatchId(value);
                      setSectionId("");
                    }}
                    options={[{ value: "", label: "All intakes" }, ...batchOptions]}
                  />
                </Field>

                <Field label="Section" id="sectionId" description="Narrow to a single class.">
                  <Select
                    id="sectionId"
                    value={sectionId}
                    onValueChange={(value: string) => setSectionId(value)}
                    options={[{ value: "", label: "All sections" }, ...sectionOptions]}
                  />
                </Field>
              </div>
            </fieldset>

            {/* ————— what ————— */}
            <Field label="Title" id="title" required>
              <Input
                value={title}
                maxLength={180}
                placeholder="Semester registration closes Friday"
                onChange={(event) => setTitle(event.target.value)}
              />
            </Field>

            <Field label="Message" id="body" required>
              <textarea
                id="body"
                value={body}
                maxLength={2000}
                rows={4}
                placeholder="What has changed, who it affects, and what the recipient must do."
                onChange={(event) => setBody(event.target.value)}
                className="focus-ring w-full rounded-[4px] border border-border bg-surface px-2.5 py-2 text-[13px] text-foreground placeholder:text-muted-foreground"
              />
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Priority" id="priority">
                <Select
                  id="priority"
                  value={priority}
                  onValueChange={(value: string) => setPriority(value as "low" | "normal" | "high")}
                  options={[
                    { value: "low", label: "Low — informational" },
                    { value: "normal", label: "Normal" },
                    { value: "high", label: "High — needs attention" },
                  ]}
                />
              </Field>

              {mode === "announcement" ? (
                <div className="flex flex-col justify-end gap-2 pb-1">
                  <label className="flex items-center gap-2 text-[12.5px] text-foreground">
                    <input
                      type="checkbox"
                      checked={publishNow}
                      onChange={(event) => setPublishNow(event.target.checked)}
                      className="size-3.5 rounded-[2px] border-border"
                    />
                    Publish immediately
                  </label>
                  <label className="flex items-center gap-2 text-[12.5px] text-foreground">
                    <input
                      type="checkbox"
                      checked={pinned}
                      onChange={(event) => setPinned(event.target.checked)}
                      className="size-3.5 rounded-[2px] border-border"
                    />
                    Pin to the top
                  </label>
                </div>
              ) : null}
            </div>

            {failure ? (
              <p role="alert" className="rounded-[4px] border border-[var(--status-short)]/35 bg-[var(--status-short)]/8 px-3 py-2 text-[12.5px]">
                {failure}
              </p>
            ) : null}

            {lastResult ? (
              <p role="status" className="rounded-[4px] border border-[var(--status-sufficient)]/35 bg-[var(--status-sufficient)]/8 px-3 py-2 text-[12.5px]">
                {lastResult}
              </p>
            ) : null}

            <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
              <p className="text-[11.5px] text-muted-foreground">
                {target === null
                  ? "Choose a group to see how many people this reaches."
                  : preview.isPending
                    ? "Counting recipients…"
                    : preview.isError
                      ? "The recipient count could not be loaded."
                      : `Reaches ${preview.data?.total ?? 0} ${preview.data?.total === 1 ? "person" : "people"}` +
                        (audience === "everyone"
                          ? ` — ${preview.data?.students ?? 0} students, ${preview.data?.faculty ?? 0} faculty`
                          : "")}
              </p>
              <Button variant="primary" size="sm" loading={sendBroadcast.isPending || createAnnouncement.isPending} disabled={!canSend} onClick={() => void onSend()}>
                {mode === "notification" ? "Send to group" : publishNow ? "Publish announcement" : "Save draft"}
              </Button>
            </div>
          </div>
        </section>

        {/* ————————————————————————————— recent ————————————————————————————— */}
        <aside aria-labelledby="recent-heading" className="rounded-[6px] border border-border bg-surface">
          <h2 id="recent-heading" className="border-b border-border px-3 py-2 text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Recent announcements
          </h2>
          {announcements.isPending ? (
            <div className="space-y-1 p-2">
              {Array.from({ length: 4 }).map((_, index) => (
                <Skeleton key={index} className="h-10 w-full" />
              ))}
            </div>
          ) : announcements.isError ? (
            <div className="p-3">
              <QueryErrorState error={announcements.error} onRetry={() => void announcements.refetch()} title="Announcements could not be loaded" />
            </div>
          ) : announcements.data.data.length === 0 ? (
            <EmptyState title="Nothing published" explanation="Announcements you publish will be listed here." />
          ) : (
            <ul className="divide-y divide-border">
              {announcements.data.data.slice(0, 8).map((announcement) => (
                <li key={announcement.id} className="px-3 py-2">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[12.5px] leading-snug text-foreground">{announcement.title}</p>
                    <Badge tone={announcement.publishedAt ? "sufficient" : "neutral"} glyph={announcement.publishedAt ? "✓" : "○"}>
                      {announcement.publishedAt ? "published" : "draft"}
                    </Badge>
                  </div>
                  <p className="mt-1 text-[10.5px] text-muted-foreground">
                    {announcement.publishedAt
                      ? formatDateTime(announcement.publishedAt)
                      : (announcement.createdAt ? formatDateTime(announcement.createdAt) : "—")}
                    {announcement.scope ? ` · ${announcement.scope.name}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
/** Maps the notification vocabulary onto the announcement one. */
function toAnnouncementPriority(value: "low" | "normal" | "high"): AnnouncementPriority {
  if (value === "high") return "urgent";
  if (value === "low") return "normal";
  return "normal";
}
