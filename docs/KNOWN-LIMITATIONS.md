# Known limitations

This document states honestly what the system does, what it does not do, and what has been
verified by execution rather than by inspection. It is written for the project report and
the viva: a reviewer who finds an unmentioned gap should consider that a defect in this
document.

Last verified: 2026-12-13.

---

## 1. What has been executed and verified

Everything in this section was run, not assumed. The commands are reproducible.

### Verified by execution

| Check | Result |
|---|---|
| `pnpm typecheck` across all five packages | **0 errors** (contracts, domain, ui, api, web) |
| `pnpm --filter @ams/contracts test` | **21 passed** |
| `pnpm --filter @ams/domain test` | **48 passed** |
| `pnpm --filter @ams/api test` (unit) | **13 passed** |
| `pnpm build` (contracts → ui → domain → api → web) | **succeeds** |
| Index creation against MongoDB Atlas | **29 models, 128 indexes, 0 failures** |
| Seed of synthetic academic data | **180 students, 12 faculty, 4 departments, 3 programmes, 18 sections, 12 courses, 69 offerings, 690 enrolments, 1 104 attendance sessions, 10 660 attendance records, 171 assessments, 1 710 assessment results** |
| API boot against Atlas + Redis Cloud | liveness `200`, readiness `ready` (Mongo + Redis both reachable) |
| Student sign-in → dashboard (browser) | renders full dashboard with real data |
| Student attendance page (browser) | 8 subjects, filters, paginated history (1 063 sessions over 43 pages) |
| Faculty sign-in → `/faculty` (browser) | lands on the faculty portal with real teaching load |
| Faculty marks attendance and submits (browser) | session persisted: 9 present, 1 absent |
| Faculty marks entry grid (browser) | 10 students, live validation, summary statistics |
| Faculty publishes a draft assessment (browser) | CT-2 moved `draft` → `published` |
| Cache invalidation after a write | student's CSE101 went 15→16 conducted and overall 89.92%→89.17% immediately |
| Draft marks invisible to students | CT-2 absent from the student view while `draft`, present after publication |
| Duplicate attendance session | rejected with `DUPLICATE_RECORD` |
| Faculty accessing an unassigned offering | rejected with `SCOPE_DENIED` (report and roster) |
| Student calling an admin endpoint | rejected with `PERMISSION_DENIED` |
| Unauthenticated access to a protected route | rejected with `UNAUTHENTICATED` |
| Idempotent attendance submission | replay returned `Idempotency-Replayed: true` |
| Administrator creates a department (browser) | persisted; audit entry `Academic record created · department · CIV` |
| Broadcast target preview (department) | 60 students, 3 faculty resolved server-side |
| Broadcast target preview (department + intake year) | 30 students — the correct cohort |
| Broadcast with no group dimension | rejected `VALIDATION_FAILED`, not sent |
| Registrar sends a notification (browser) | "Sent to 60 of 60 recipients"; student's unread count incremented and the notice appears in their feed |

### Verified arithmetic, by hand, against the live data

For the seeded student `BTCS230001`:

- Present 104, late 3, excused 1, absent 12 → **conducted 119** (120 records − 1 excused, because the institution policy excludes excused absences from the denominator).
- **Attended 107** (104 present + 3 late, because the policy credits late as attendance).
- 107 ÷ 119 = **89.9%**, which is what the dashboard reports. The overall figure is a sum of tallies, not a mean of subject percentages.

---

## 2. Not implemented

These are real gaps. None of them is a placeholder that pretends to work — where a feature
is absent, the screen says so or the route does not exist.

### Administrator create operations

**Implemented and verified in the browser:**

- Departments, programmes, batches and sections — `/admin/structure`.
- Academic years and terms — `/admin/terms`.
- Courses — `/admin/courses`.
- Course offerings — `/admin/offerings`.
- Student accounts — `/admin/students`.
- Faculty accounts — `/admin/faculty`.

Each create form is generated from the same Zod schema the API validates with, so a value
the API would reject cannot be submitted. A generated temporary password is displayed once
and cannot be retrieved again.

**Still missing:** *editing* and *archiving* from the browser. The API exposes both
(`PATCH` and `POST :id/archive`) and the archive path preserves history rather than deleting,
but the web screens only create and list.

### Correction request review screen

`GET/POST /api/v1/corrections` and `POST /api/v1/corrections/:id/review` are implemented,
permission-gated, and audited — an approval applies the change and appends a revision
atomically. The administrator screen at `/admin/corrections` **states this and does not
render a queue**. There is no client hook for it.

### CSV import UI

The two-phase import (`preview` then `commit`) is implemented server-side, including
row-level validation, in-file and against-database duplicate detection, reference
resolution by code, bounded error retention and single-use generated credentials. There is
**no upload screen** in the web client.

### Administrator account creation forms

Creating a student or faculty account is possible through the API and through the CSV
import path; the admin portal lists and searches accounts but has no "create account" form.

### Announcement and notification authoring

**Implemented and verified:** `/admin/announcements` composes both artefact types and targets
them by department, programme, intake year (batch) and section.

- *Send notification* resolves recipients server-side and reports the live count before
  sending ("Reaches 60 people"). Verified: sent to 60, student received it, unread count
  incremented.
- *Publish announcement* creates pinned/prioritised durable content, published or as a draft.

A broadcast target with no group dimension is **refused**, so "everyone" cannot happen by
accident.

**Still missing:** editing or archiving a published announcement from the browser, and a
scheduled-send facility.

### Institutional settings editing

`/admin/settings` renders the institution profile, session policy, retention windows and
role permission bundles as a read-only definition list. The API supports editing, with
audit diffs. Editing is deliberately not offered because changing the attendance
requirement or assessment scheme changes what every student sees, and that control needs a
confirmation-and-reason flow that was not built.

---

## 3. Implemented but not fully verified

| Area | State |
|---|---|
| English-only UI | No internationalisation layer. The seeded institution is Indian and the copy is British English. |
| Dark theme | Implemented with a pre-paint script and a persisted preference; verified by toggling in the browser, not audited for contrast on every surface. |
| Mobile layout | Responsive breakpoints, a bottom navigation bar and a separate "More" sheet are implemented; the layout was **not** exercised on a physical device or in a device-emulation pass beyond a narrow viewport. |
| Accessibility | Semantic landmarks, table captions and `scope`, labelled controls, `aria-current`, skip link, focus rings and status-as-glyph-plus-label are in place. **No automated axe/Lighthouse audit has been run**, so WCAG 2.2 AA conformance is a design intent, not a measured claim. |
| Keyboard-only operation of the marks grid | `Enter` moves to the next row and paste distributes a column. Tab order through the grid was not formally tested. |
| CSV import duplication detection | The logic is unit-tested in isolation; the full end-to-end path with a real upload has not been exercised because there is no upload screen. |
| Background jobs | The job runner, handlers (cache reconciliation, shortage scan, bulk notification, maintenance) and admin endpoints exist and run **inside the API process** (`JOBS_INLINE=true`). No job has been triggered end to end in this session. |
| Rate limiting | Implemented as a fixed-window counter on the shared store with a per-instance fallback. Verified only insofar as sign-in succeeded repeatedly; no load test of the limiter was run. |
| Redis outage behaviour | The design is explicit (cached reads fall back to MongoDB; sessions and rate limits fail closed). The fallback path is exercised by unit tests of the store contract, **not** by taking Redis down during this session. |
| Concurrent attendance submission | Optimistic concurrency (`expectedVersion`) and the unique index are implemented. A true two-client race was not reproduced. |
| Integration test suite | `vitest` is configured with a MongoDB-memory-server replica-set harness in `apps/api/src/testing/`. **No integration test file has been written yet**, so `pnpm test:integration` has nothing to run. |
| End-to-end test suite | Playwright is not installed or configured. The workflows listed in §1 were driven manually through the browser. |

---

## 4. Deliberate scope decisions

| Decision | Why |
|---|---|
| **No background worker process** | The API runs the job runner inline. A second deployable would add build surface and a process to explain in a viva without adding a capability at this scale. The job code is in `apps/api/src/modules/jobs/` and is transport-agnostic. |
| **No BullMQ** | It requires `maxmemory-policy noeviction`, and the managed Redis this project uses exposes an immutable `volatile-lru` under which queued jobs can be evicted silently. Job state therefore lives in MongoDB. Documented in `docs/adr/0007-background-job-execution.md`. |
| **Server-side sessions, not JWT** | Revocation must be immediate when an account is suspended or a password changes. A JWT cannot do that without a lookup, at which point it has the same cost and fewer guarantees. |
| **No semester examination results, fees, payroll, hostel, library, transport or admissions** | Out of scope by the brief. The legacy single-portal app that implemented fees and exam forms was archived under `legacy/bwuweb-portal/` rather than merged. |
| **No multi-tenancy** | Single institution. `institutional_settings` is a singleton keyed by a fixed `key`, which leaves a path to per-institution rows without a schema change. |
| **No WebSockets or SSE** | Notifications are durable MongoDB records polled on navigation; the unread count is cached briefly. Real-time delivery is not justified for an academic portal. |

---

## 5. Known defects and rough edges

1. **Lint is not clean.** 44 findings remain: 30 in `apps/api`, 13 in `apps/web`, 1 in
   `packages/ui`. They are predominantly unused imports and `no-base-to-string` warnings
   where a `Record<string, unknown>` value is narrowed. None is a functional defect, and
   type checking passes with zero errors, but the number is not zero and should be reduced
   before submission.

2. **The API logs no per-request lines.** `pino-http` is a dependency but is not mounted in
   `createApp`, so request logs are absent. Application events (startup, connection state,
   audit writes) *are* logged. Adding the middleware is a one-line change.

3. **`subjectsBelowThreshold` on the administrator dashboard is computed against the
   institution aggregate**, so it can report `0` while 38 individual students are short —
   which is arithmetically correct (a subject's pooled average can sit above the threshold
   while individual students fall below) but is a confusing figure to label "subjects below
   requirement". It should be relabelled or redefined.

4. **Session listing shows every session the account has.** In development the seed reuses
   one password, so the session security page is busy; in normal use there would be one or
   two entries.

5. **The seed takes roughly six minutes** at 180 students because it issues one
   `updateOne` per session to recompute count snapshots. Correct, just slow.

---

## 6. Security posture, honestly stated

Implemented and verified by the checks in §1:

- Argon2id password hashing with parameters stored in the PHC string.
- Session cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` in production; the CSRF
  token is a separate readable cookie echoed in a header and compared in constant time.
- Every sensitive route independently verifies authentication, account status, permission,
  and — for offering-scoped data — that the caller is an assigned instructor.
- Request bodies are parsed by Zod schemas, so unknown fields cannot reach a write.
- Errors return a machine-readable code and a correlation id; stack traces never leave the
  server.
- The audit log is append-only: no update or delete route exists anywhere in the
  application.

**A defect found and fixed during verification, worth recording:**

- `sanitizeFilter` had been enabled globally as a NoSQL-injection defence. Measurement
  showed it also wrapped *legitimate* operators, breaking every `$in` and `$gte` query in
  the product. It was removed, and the defence became "no filter is ever constructed from
  request input" — which is stronger and is enforced by the per-endpoint Zod allow-lists.
- The CSRF middleware originally derived its expected token from `req.auth`, which made it
  dependent on `authenticate` having run first. Every route was ordered the other way, so
  every mutation was rejected. It now reads the session cookie directly.
- The attendance history endpoint did not restrict to the student's own enrolments, so it
  returned every session in the institution. Fixed and re-verified (124 records, only the
  student's eight subjects).
- The web client's CSP omitted `unsafe-eval`, which React 19 requires in development. The
  resulting hydration failure made the sign-in form fall back to a native `GET`, placing the
  password in the query string. The CSP is now environment-aware and the form posts instead.

**Residual risks** a reviewer should know about:

- The development `.env` files in `apps/api/` and `apps/web/` contain the managed MongoDB
  and Redis credentials supplied for this project. They are gitignored. They must be
  rotated before any real deployment, and they must not be pasted into a report.
- One password is shared by every seeded account. That is stated in the seed output and is
  appropriate only for demonstration.
- There is no dependency-audit step wired into a CI job that has actually been run.

---

## 7. What to do next, in priority order

1. Write the administrator create/edit forms for academic structure, courses, offerings and
   accounts — the API already supports them.
2. Write the correction-request queue and the announcement authoring screen.
3. Add the CSV upload screen over the existing two-phase import.
4. Write the integration test file the harness was built for: authentication, student data
   isolation, faculty assignment restriction, duplicate prevention, publication visibility.
5. Reduce lint findings to zero.
6. Mount `pino-http` so every request is logged with its correlation id.
7. Run an automated accessibility audit and a mobile device pass, and record the results.