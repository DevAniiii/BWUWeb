# Attendance monitoring and faculty reminders

An automated system that notices when a class has been held but its attendance register was
never submitted, and reminds the faculty member responsible.

---

## 1. The problem it solves

A faculty member teaches a class, walks out, and forgets to enter the register. Nobody notices
until a student asks about their attendance percentage three weeks later, by which point the
register has to be reconstructed from memory or abandoned. A missing register damages the
student's record and the institution's data quality, and it is entirely preventable.

This module closes the gap by comparing **what should have happened** (the timetable) with
**what did happen** (attendance sessions), and chasing the person responsible.

**It never marks a student absent.** A missing register is an administrative gap owned by the
faculty member, not an academic judgement about the student. The service only ever creates
notifications.

---

## 2. The data model, and why there are two collections

| Collection | What it holds | Example |
|---|---|---|
| `timetable_entries` | A **weekly rule** | "CSE301, BTCS 23-A, Ritika Bannerjee, Tuesdays 11:15–12:15, P3, from 2026-10-04 to 2027-01-10" |
| `class_occurrences` | **One concrete class** | "CSE301 on Tuesday 2026-10-14, 11:15–12:15" |

This separation is the central design decision. If attendance pointed at a timetable entry,
editing next month's timetable would silently rewrite which day last week's students were
marked present for. Because each occurrence is generated once and then owns its own date, an
edit to the rule only regenerates occurrences **from today onward** — anything cancelled,
rescheduled, marked, or already past is left untouched.

`calendar_entries` holds holidays and non-working days. A holiday is skipped during
generation rather than generated and cancelled, so a class never appears to have been
scheduled on a day the institution was closed.

### Occurrence identity

An occurrence is uniquely identified by `(courseOfferingId, scheduledDate, period)`. That is
also the unique index, which gives two properties at once:

- A **duplicate** occurrence is impossible, so occurrence generation is idempotent and can run
  on every boot, after every timetable edit, and on every monitoring tick.
- A subject taught **twice on the same day** is representable, because the periods differ —
  which is the legitimate case the brief calls out.

### Why the status is not stored

Only two facts are persisted: `cancelled` and `rescheduled`. Nothing else in the system knows
a class was called off, so those cannot be derived. The other six statuses — `upcoming`,
`in_progress`, `awaiting_submission`, `draft`, `pending`, `submitted` — are computed on every
read from the clock and the attendance records.

Storing them would create a second source of truth that drifts the moment a faculty member
submits. It would also mean a class that a faculty member is looking at could show
"awaiting submission" while a reminder about it is already in their bell.

---

## 3. Monitoring statuses

Derived by `deriveMonitoringStatus` in `packages/domain/src/monitoring.ts`, in this order:

| Status | Condition |
|---|---|
| `cancelled` | the occurrence was cancelled — a stored fact |
| `rescheduled` | the occurrence was moved — a stored fact |
| `submitted` | attendance is `submitted` |
| `draft` | a session exists but is still `draft` |
| `upcoming` | now is before the scheduled start |
| `in_progress` | now is between start and end |
| `awaiting_submission` | ended, still inside the grace period |
| `pending` | ended, grace expired, nothing submitted |

Two rules are worth stating explicitly:

- **A draft is not a submission.** `draft` outranks the clock, because once somebody has
  started entering a register the useful message is "finish it", not "you have not started".
  It is still treated as outstanding, and `pending` is never reported for it.
- **A cancelled class is never chased**, whatever the clock says.

---

## 4. Reminder policy

```
class ends ──15 min──▶ first reminder ──2 h──▶ second reminder
                                          6:00 PM ──▶ daily digest
```

Default configuration:

| Setting | Default | Meaning |
|---|---|---|
| `graceMinutes` | 15 | how long after the end before the register is overdue |
| `firstReminderMinutes` | 15 | first reminder, measured from the scheduled end |
| `secondReminderMinutes` | 120 | second reminder, if still outstanding |
| `dailySummaryTime` | `18:00` | local time of the digest of everything still pending |
| `enabled` | `true` | whether the monitor runs at all |
| `occurrenceHorizonDays` | 28 | how far ahead occurrences are generated |

All are configurable through institutional settings and validated as a group, because
`graceMinutes > firstReminderMinutes` would mean the first reminder could never fire — the
class would still be `awaiting_submission` when it was due.

### Why stages are measured from the scheduled end

Each stage is a threshold against the **scheduled end time**, not against the previous
reminder. This makes the policy idempotent: running the monitor every five minutes, or once
after a six-hour outage, produces the same stage for the same class. If stages were measured
from each other, a missed run would skip a stage or replay one.

---

## 5. The monitoring pass

Runs every five minutes via `node-cron`, and **once immediately on start** — so a server that
was down over a weekend still notices Monday's gaps within seconds of becoming available.

```
1. Generate occurrences for the configured horizon.
2. Read occurrences from the last 7 days.
3. For each: resolve its session state, derive the status.
4. If submitted → resolve every outstanding reminder for that class.
5. If cancelled or rescheduled → stop; the task never existed.
6. If outstanding → add to that faculty member's digest list.
7. Compute the due stage; insert a notification if it is new.
8. After the loop: send one daily digest per faculty member, if due.
```

A pass over 58 occurrences takes about 22 seconds against a remote Atlas cluster, so the
`POST /admin/monitoring/run` endpoint exists for demonstration but is **not** the production
path. The scheduler is.

### Idempotency: three layers, in order of increasing authority

1. The reminder **stage** is a function of elapsed time, not of run count.
2. A Redis marker records "this stage was dispatched" (short-lived).
3. The `dedupeKey` **unique index** refuses the duplicate.

The third is the guarantee; the first two are optimisations. With Redis down the feature still
cannot double-notify — it merely becomes slightly more expensive. Verified: two passes over
the same window produced 96 reminders with **zero duplicate dedupe keys**.

The dedupe key is `attendance:<userId>:<occurrenceId>:<stage>`.

---

## 6. MongoDB versus Redis

| Concern | MongoDB | Redis |
|---|---|---|
| Notification records | **authoritative** | — |
| Reminder delivery history | **authoritative** (`resolvedAt`, `reminderStage`) | — |
| Duplicate prevention | **final guarantee** (unique index) | short-lived marker |
| Unread notification count | derived from records | cached, invalidated on write |
| Timetable and occurrences | **authoritative** | not cached (they change with edits) |
| Reminder configuration | **authoritative** in settings | — |

Redis is never the only location for anything that must survive: a flushed Redis loses markers
and cached counts, both of which are reconstructed from MongoDB.

---

## 7. Notification model

Beyond the existing fields, a reminder carries:

| Field | Purpose |
|---|---|
| `occurrenceId` | which class this is about |
| `attendanceSessionId` | the register, when one exists (typically an abandoned draft) |
| `reminderStage` | `first` \| `second` \| `daily` |
| `resolvedAt` | when the task stopped being outstanding |

`resolvedAt` is deliberately **separate from `readAt`**. A notification can be resolved but
unread (attendance was submitted before the faculty member looked) or read but unresolved (they
saw it and did nothing). Collapsing the two would make the unread badge lie.

Resolved notifications are **never deleted** — they stay in the history as the record that a
reminder was issued, but they stop representing a task.

---

## 8. Faculty experience

- **Dashboard panel** — "Attendance to submit" lists classes from the last seven days with a
  status, a timing and a contextual action. The seven-day window is deliberate: on a Monday, a
  register left unsubmitted on Friday is still owed.
- **Deterministic summary** — the server composes one sentence: *"You have 6 pending attendance
  submissions. Programming Fundamentals and Computer Networks and Database Management Systems
  require your attention."* It is computed in the service, so the dashboard, the digest
  notification and any future assistant describe the situation identically.
- **Action links** — `Mark attendance` opens `/faculty/attendance?offering=…&date=…&slot=…`, so
  the marking screen opens on the right class rather than making the recipient hunt for it. A
  draft instead opens `?session=…` with the label *Continue draft*.
- **Notifications** — the existing bell, dropdown and page, with `attendance_reminder` and
  `attendance_digest` types, polling every 30 seconds and refetching on window focus.

### About the "smart assistant"

The pending-attendance summary is **deterministic arithmetic and a template**, not a model
call. An LLM adds value only when asked to prioritise across a week or summarise a pattern of
recurring delays, which is a separate optional path. Doing it deterministically means the
feature works with no API key, no network dependency and no possibility of the assistant
inventing a class that does not exist.

---

## 9. Submission synchronisation

When a faculty member submits attendance:

1. Records are persisted and the session becomes `submitted`.
2. The occurrence matching `(offering, date, slot)` is linked via `attendanceSessionId`.
3. Every reminder for that occurrence is resolved (`resolvedAt` set).
4. Notification caches are invalidated.
5. Students' attendance summaries are invalidated — they now see the class.

Steps 2–4 run **after the commit and are non-fatal**: the register is saved and the students'
records are correct, so a failure in the monitoring bookkeeping must not turn a successful
submission into an error. The next monitoring pass repairs it, because it resolves reminders
for any occurrence whose session reads `submitted`.

A register entered for a class that is **not** on the timetable (a make-up class) simply has no
occurrence to link. The session is still valid; the reminder system never raised one for it.

---

## 10. Testing

`packages/domain/src/monitoring.test.ts` — **27 cases**, all pure:

| Scenario | Covered |
|---|---|
| Class has not started | ✔ |
| Class currently running | ✔ |
| Ended, inside grace period | ✔ |
| Grace period boundary (exclusive) | ✔ |
| Attendance submitted | ✔ |
| Not submitted | ✔ |
| Draft only | ✔ |
| Cancelled | ✔ |
| Rescheduled | ✔ |
| Two classes, same subject, same day | ✔ |
| Monitor runs repeatedly (same stage) | ✔ |
| Reconﬁgured policy | ✔ |
| Grace longer than first threshold | ✔ |
| Daily summary timing and once-per-day | ✔ |

Verified against the live database and API:

- Seeded 48 timetable entries → **672 class occurrences**, 1 institution holiday.
- Monitoring pass over a week: **5 pending classes** for one faculty member, summary correct.
- Two consecutive passes: **96 reminders, 12 digests, 0 duplicate dedupe keys**.
- Reminder body and deep link match the specified format exactly.
- Faculty notification feed shows the digest and reminders; unread count is correct.
- Dashboard renders "Attendance to submit" with pending badges and working action links.

---

## 11. Known limitations of this module

1. **No recurring-room conflict check.** Faculty and section clashes are rejected; two classes
   in the same room at the same time are not, because rooms are free text rather than a
   modelled entity.
2. **The monitoring pass takes ~20 s** on a remote database. It is correct and idempotent but
   not incremental; a production system would narrow the query further.
3. **No email or browser push.** In-app notifications only, as the brief permits. The digest is
   the intended daily touchpoint.
4. **No admin UI for the timetable yet.** The API is complete (create, update, archive, cancel,
   reschedule, calendar) and the faculty side is finished, but the administrator's timetable
   screen is not wired.
5. **No LLM integration.** The deterministic summary is implemented; the optional AI path is
   not, and the brief allows this.
6. **Occurrence regeneration wipes future occurrences** for a rule when it is edited, which
   discards a future cancellation recorded against one of them. The API refuses to edit a rule
   whose future occurrences have attendance, so this only affects cancelled future classes.