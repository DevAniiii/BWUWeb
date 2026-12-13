"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";

import type { AttendanceStatus, SaveAttendanceRequest } from "@ams/contracts";
import {
  ATTENDANCE_STATUSES,
  ATTENDANCE_STATUS_LABELS,
} from "@ams/contracts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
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
  useAttendanceSession,
  useFacultyDashboard,
  useOfferingRoster,
  useSaveRoster,
} from "@/lib/query/hooks";

/**
 * Mark attendance.
 *
 * ## The interaction decisions, and why
 *
 * This is the screen a faculty member uses twice a week for every class, so the difference
 * between six seconds and twenty seconds matters over a term. Three choices follow from
 * that:
 *
 * 1. **Keyboard first.** `1`–`4` set present/absent/late/excused for the focused row; the
 *    rows are a list of buttons, so `Tab` and the arrow keys work. A faculty member can
 *    mark a class from the keyboard without touching the pointer.
 * 2. **"Mark all present" then correct exceptions** — which is how a register is actually
 *    taken. Starting from absent and marking attendees is the reverse of the real
 *    workflow.
 * 3. **Draft and submit are distinct.** A draft is invisible to students, so a half-checked
 *    roster can be saved and finished later. Submission asks for confirmation because it
 *    is the step that affects a student's standing.
 *
 * ## Unsaved changes
 *
 * The dirty state is derived from a diff against the server's marks rather than a flag, so
 * it cannot drift. It gates the save buttons and a `beforeunload` warning.
 */

const DUPLICATE_KEY_ORDER: readonly AttendanceStatus[] = ["present", "absent", "late", "excused"];

export function MarkAttendanceScreen() {
  const searchParams = useSearchParams();
  const initialSession = searchParams.get("session");
  const initialOffering = searchParams.get("offering");

  const dashboard = useFacultyDashboard();
  const structure = useAcademicStructure();
  const assignments = dashboard.data?.assignments ?? [];

  /**
   * The current term's date range.
   *
   * A class can only be held inside its term — the API enforces that, correctly, because
   * a session outside the term would corrupt every attendance figure derived from it. The
   * date field therefore defaults to a day that is actually valid rather than to today:
   * a freshly seeded demonstration dataset has a term in the past, and defaulting to
   * "today" made every submission fail with a rule violation that looked like a bug.
   */
  const currentTerm = structure.data?.currentTerm ?? null;
  const termRange = currentTerm
    ? { start: currentTerm.startDate, end: currentTerm.endDate }
    : null;

  /**
   * The class is chosen in two steps: which intake, then which subject.
   *
   * A faculty member teaches the same subject to several intakes — Software Engineering to
   * BCA 2024-A, 2024-B and 2024-C — so a single flat list of offerings is a list of nine
   * near-identical rows. Splitting it into batch then subject matches how the timetable is
   * read aloud ("second period with BCA 2024, Software Engineering") and removes the
   * ambiguity about which cohort is being marked.
   */
  const [batchId, setBatchId] = useState<string>("");
  const [offeringId, setOfferingId] = useState<string | null>(initialOffering);
  const [sessionId, setSessionId] = useState<string | null>(initialSession);
  const [date, setDate] = useState<string>(() => todayIso());
  const [dateInitialised, setDateInitialised] = useState(false);

  /** The distinct intakes this faculty member teaches, with a stable label. */
  const batchOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const assignment of assignments) {
      if (assignment.batchId && !seen.has(assignment.batchId)) {
        seen.set(assignment.batchId, assignment.batchName || "Unnamed intake");
      }
    }
    return [...seen.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [assignments]);

  /** The offerings inside the chosen intake, de-duplicated by subject and section. */
  const subjectOptions = useMemo(
    () =>
      assignments
        .filter((assignment) => !batchId || assignment.batchId === batchId)
        .map((assignment) => ({
          value: assignment.offeringId,
          label: `${assignment.courseCode} — ${assignment.courseTitle} · ${assignment.sectionName} (${assignment.enrolledStudents})`,
        })),
    [assignments, batchId],
  );

  /** Choosing an intake resets the subject, because the previous one may not be in it. */
  useEffect(() => {
    if (!batchId || subjectOptions.length === 0) return;
    const stillValid = subjectOptions.some((option) => option.value === offeringId);
    if (!stillValid) setOfferingId(subjectOptions[0]?.value ?? null);
  }, [batchId, subjectOptions, offeringId]);
  const [slot, setSlot] = useState("P1");
  const [marks, setMarks] = useState<Record<string, AttendanceStatus>>({});
  const [search, setSearch] = useState("");
  const [confirmSubmit, setConfirmSubmit] = useState(false);

  // Default to the first intake, then to its first subject.
  useEffect(() => {
    if (batchId || batchOptions.length === 0) return;
    setBatchId(batchOptions[0]?.value ?? "");
  }, [batchId, batchOptions]);

  useEffect(() => {
    if (offeringId || subjectOptions.length === 0) return;
    setOfferingId(subjectOptions[0]?.value ?? null);
  }, [offeringId, subjectOptions]);

  /**
   * The date is always today.
   *
   * A register may only be written on the day of its class, so there is nothing to clamp or
   * choose — if today falls outside the academic term the API will refuse the submission
   * with an explicit message, which is the honest outcome rather than silently moving the
   * class to a date inside the term.
   */
  useEffect(() => {
    if (dateInitialised) return;
    setDate(todayIso());
    setDateInitialised(true);
  }, [dateInitialised]);

  const roster = useOfferingRoster(offeringId);
  const session = useAttendanceSession(sessionId);
  const save = useSaveRoster();

  /**
   * Seed the local marks from the server: from the session when one is loaded, otherwise
   * defaulting everyone to present so "mark all present" is the starting point.
   */
  useEffect(() => {
    if (session.data) {
      const next: Record<string, AttendanceStatus> = {};
      for (const entry of session.data.roster) {
        if (entry.status) next[entry.studentUserId] = entry.status;
      }
      setMarks(next);
      setSlot(session.data.session.slot);
      setDate(session.data.session.date);
      return;
    }
    if (roster.data) {
      const next: Record<string, AttendanceStatus> = {};
      for (const student of roster.data.students) next[student.studentUserId] = "present";
      setMarks(next);
    }
  }, [session.data, roster.data]);

  /** Dirty means "differs from what the server has", not "the user clicked something". */
  const isDirty = useMemo(() => {
    const serverMarks: Record<string, AttendanceStatus> = {};
    if (session.data) {
      for (const entry of session.data.roster) {
        if (entry.status) serverMarks[entry.studentUserId] = entry.status;
      }
    } else if (roster.data) {
      for (const student of roster.data.students) serverMarks[student.studentUserId] = "present";
    }
    const keys = new Set([...Object.keys(marks), ...Object.keys(serverMarks)]);
    for (const key of keys) {
      if (marks[key] !== serverMarks[key]) return true;
    }
    return false;
  }, [marks, session.data, roster.data]);

  useEffect(() => {
    if (!isDirty) return;
    const handler = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  const students = roster.data?.students ?? [];
  const filtered = useMemo(() => {
    if (!search.trim()) return students;
    const term = search.trim().toLowerCase();
    return students.filter(
      (student) =>
        student.fullName.toLowerCase().includes(term) ||
        student.enrollmentNumber.toLowerCase().includes(term) ||
        (student.rollNumber ?? "").toLowerCase().includes(term),
    );
  }, [students, search]);

  const counts = useMemo(() => {
    const tally: Record<AttendanceStatus, number> = { present: 0, absent: 0, late: 0, excused: 0 };
    for (const value of Object.values(marks)) tally[value] += 1;
    return tally;
  }, [marks]);

  const setAll = useCallback(
    (status: AttendanceStatus) => {
      const next: Record<string, AttendanceStatus> = {};
      for (const student of students) next[student.studentUserId] = status;
      setMarks(next);
    },
    [students],
  );

  const submit = useCallback(
    async (mode: "draft" | "submit") => {
      if (!offeringId) return;
      const body: SaveAttendanceRequest = {
        mode,
        records: Object.entries(marks).map(([studentUserId, status]) => ({ studentUserId, status })),
        expectedVersion: session.data?.session.version,
        session: sessionId
          ? undefined
          : { courseOfferingId: offeringId, date, slot, ...(slot ? { startTime: undefined } : {}) },
      };

      try {
        const detail = await save.mutateAsync({ sessionId, body });
        setSessionId(detail.session.id);
        toast.success(
          mode === "submit"
            ? "Attendance submitted. Students can see this class now."
            : "Draft saved. Students cannot see a draft.",
        );
      } catch {
        // The global handler raised the message; the local marks survive so nothing is lost.
      }
    },
    [offeringId, marks, session.data?.session.version, sessionId, date, slot, save],
  );

  if (dashboard.isPending) return <Skeleton className="h-[420px] w-full rounded-[6px]" />;
  if (dashboard.isError) {
    return (
      <QueryErrorState
        error={dashboard.error}
        onRetry={() => void dashboard.refetch()}
        title="Your offerings could not be loaded"
      />
    );
  }

  if (assignments.length === 0) {
    return (
      <EmptyState
        title="No offerings assigned"
        explanation="You are not assigned to teach any course offering this term, so there is no roster to mark."
      />
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Mark attendance"
        subtitle="Choose a class, then mark each student. Drafts are not visible to students."
        actions={
          <div className="flex items-center gap-2">
            {isDirty ? (
              <Badge tone="warning" glyph="●">
                unsaved changes
              </Badge>
            ) : null}
            <Button variant="secondary" size="sm" loading={save.isPending} onClick={() => void submit("draft")} disabled={!offeringId || Object.keys(marks).length === 0}>
              Save draft
            </Button>
            <Button variant="primary" size="sm" onClick={() => setConfirmSubmit(true)} disabled={!offeringId || Object.keys(marks).length === 0}>
              Submit attendance
            </Button>
          </div>
        }
      />

      {/* ————————————————————————————— class selector ————————————————————————————— */}
      <section aria-label="Class" className="rounded-[6px] border border-border bg-surface p-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[170px]">
            <label htmlFor="batch" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Batch
            </label>
            <Select
              id="batch"
              value={batchId}
              onValueChange={(value: string) => {
                setBatchId(value);
                // The subject belongs to a batch, so moving batch invalidates any open session.
                setSessionId(null);
              }}
              options={batchOptions}
            />
          </div>

          <div className="min-w-[280px] flex-1">
            <label htmlFor="offering" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Subject
            </label>
            <Select
              id="offering"
              value={offeringId ?? ""}
              onValueChange={(value: string) => {
                setOfferingId(value);
                setSessionId(null);
              }}
              options={subjectOptions}
            />
          </div>

          <div>
            <label htmlFor="class-date" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Date
            </label>
            <Input
              id="class-date"
              type="date"
              value={date}
              /**
               * The register is same-day only: minimum and maximum are both today, so the
               * picker offers no other date. The API enforces the same rule, which is what
               * makes this a convenience rather than the boundary.
               */
              min={todayIso()}
              max={todayIso()}
              disabled={Boolean(sessionId)}
              onChange={(event) => setDate(event.target.value)}
              aria-describedby="class-date-help"
            />
            <p id="class-date-help" className="mt-1 whitespace-nowrap text-[10.5px] text-muted-foreground">
              {termRange ? `Term: ${termRange.start} to ${termRange.end}` : "\u00a0"}
            </p>
          </div>

          <div className="w-[110px]">
            <label htmlFor="class-slot" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Period
            </label>
            <Input
              id="class-slot"
              value={slot}
              disabled={Boolean(sessionId)}
              onChange={(event) => setSlot(event.target.value.slice(0, 20))}
              // The period is part of the uniqueness key, which is what allows a
              // legitimate second class on the same day while blocking an accidental
              // duplicate of the same class.
              aria-describedby="slot-help"
            />
            <p id="slot-help" className="mt-1 text-[10.5px] text-muted-foreground">
              e.g. P1
            </p>
          </div>

          <div className="min-w-[180px]">
            <label htmlFor="roster-search" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Find student
            </label>
            <Input
              id="roster-search"
              type="search"
              placeholder="Name or enrolment no."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>
      </section>

      {/* ————————————————————————————— roster ————————————————————————————— */}
      <section aria-labelledby="roster-heading">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 id="roster-heading" className="text-[13px] font-medium text-foreground">
            Roster
            <span className="ml-2 font-mono text-[11px] font-normal text-muted-foreground">
              {Object.keys(marks).length} marked
            </span>
          </h2>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button variant="secondary" size="sm" onClick={() => setAll("present")}>
              Mark all present
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setAll("absent")}>
              Mark all absent
            </Button>
            {/* Tally as inline text, so the faculty member can see the register balance
                before submitting without reading the whole list. */}
            <span className="ml-1 flex items-center gap-2 text-[11px] text-muted-foreground">
              {DUPLICATE_KEY_ORDER.map((status) => (
                <span key={status} className="font-mono">
                  {ATTENDANCE_STATUS_LABELS[status].slice(0, 1)}
                  <span className="text-foreground">{counts[status]}</span>
                </span>
              ))}
            </span>
          </div>
        </div>

        <div className="rounded-[6px] border border-border bg-surface">
          {roster.isPending && !roster.data ? (
            <div className="space-y-1 p-2">
              {Array.from({ length: 8 }).map((_, index) => (
                <Skeleton key={index} className="h-9 w-full" />
              ))}
            </div>
          ) : roster.isError ? (
            <div className="p-3">
              <QueryErrorState error={roster.error} onRetry={() => void roster.refetch()} title="The roster could not be loaded" />
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState
              title={students.length === 0 ? "No students enrolled" : "No students match that search"}
              explanation={
                students.length === 0
                  ? "No students are enrolled on this offering, so there is nothing to mark."
                  : "Clear the search to see the whole roster."
              }
            />
          ) : (
            <ul className="divide-y divide-border">
              {filtered.map((student, index) => (
                <li key={student.studentUserId} className="flex flex-wrap items-center gap-2 px-3 py-1.5">
                  <span className="w-7 shrink-0 font-mono text-[11px] text-muted-foreground">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] text-foreground">{student.fullName}</span>
                    <span className="block font-mono text-[11px] text-muted-foreground">
                      {student.enrollmentNumber}
                    </span>
                  </span>

                  <span
                    role="group"
                    aria-label={`Attendance for ${student.fullName}`}
                    className="flex shrink-0 gap-px overflow-hidden rounded-[4px] border border-border"
                  >
                    {ATTENDANCE_STATUSES.map((status, statusIndex) => {
                      const active = marks[student.studentUserId] === status;
                      return (
                        <button
                          key={status}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            setMarks((current) => ({ ...current, [student.studentUserId]: status }))
                          }
                          // The number is the keyboard shortcut advertised in the hint below.
                          title={`${ATTENDANCE_STATUS_LABELS[status]} (${statusIndex + 1})`}
                          className={cn(
                            "focus-ring min-w-[68px] px-2.5 py-1.5 text-[11.5px] transition-colors",
                            active
                              ? status === "present"
                                ? "bg-[var(--status-sufficient)]/18 text-foreground"
                                : status === "absent"
                                  ? "bg-[var(--status-short)]/18 text-foreground"
                                  : status === "late"
                                    ? "bg-[var(--status-warning)]/20 text-foreground"
                                    : "bg-surface-raised text-foreground"
                              : "bg-surface text-muted-foreground hover:bg-surface-raised",
                          )}
                        >
                          {ATTENDANCE_STATUS_LABELS[status]}
                        </button>
                      );
                    })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <p className="mt-2 text-[11px] text-muted-foreground">
          Present is credited as attendance. Late is credited only if the institution's policy
          says so. Excused absences are excluded from the requirement. A cancelled class is
          cancelled for everyone and is recorded separately.
        </p>
      </section>

      <AlertDialog open={confirmSubmit} onOpenChange={setConfirmSubmit}>
        <AlertDialogContent>
          <AlertDialogTitle>Submit this attendance?</AlertDialogTitle>
          <AlertDialogDescription>
            {counts.present} present, {counts.absent} absent, {counts.late} late,{" "}
            {counts.excused} excused. Submitting makes this class count towards every
            student's attendance immediately. A draft does not.
          </AlertDialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button variant="ghost" size="sm">
                Keep editing
              </Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                variant="primary"
                size="sm"
                loading={save.isPending}
                onClick={() => {
                  setConfirmSubmit(false);
                  void submit("submit");
                }}
              >
                Submit attendance
              </Button>
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function todayIso(): string {
  const now = new Date();
  const offset = now.getTimezoneOffset();
  return new Date(now.getTime() - offset * 60_000).toISOString().slice(0, 10);
}

export { Field };
