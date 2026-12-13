# Domain Model

**Status:** the entity relationships, the course-definition/course-offering split and
the embedding decisions are **verified** against `packages/contracts/src/academic.ts`,
`courses.ts`, `attendance.ts`, `assessments.ts`, `settings.ts` and
`apps/api/src/infra/db/schema-conventions.ts`. Field-level Mongoose schemas exist
only for `users`, `institutional_settings`, `attendance_policies` and
`assessment_schemes`; the remaining collection definitions are **design intent**.

## 1. The academic hierarchy

Six levels, each answering a different question
(`packages/contracts/src/academic.ts`):

| Level | Question it answers | Example |
| --- | --- | --- |
| Department | Who owns the subject academically? | Computer Science and Engineering |
| Programme | What degree is the student enrolled in? | B.Tech Computer Science and Engineering |
| Academic year | Which institutional session? | 2025–2026 |
| Academic term | Which teaching period inside it? | Odd Semester 2025 |
| Batch | Which cohort was admitted together? | CSE 2023 intake |
| Section | Which teaching group inside the batch? | CSE-3A |

The hierarchy is modelled explicitly rather than collapsed into a single "class"
concept because each level is a distinct filter on a different administrator screen.
Attendance and internal marks hang off the **lowest useful level**, the course
offering, because that is the only level at which "who teaches it" and "who is
enrolled" have an unambiguous answer.

## 2. Entity relationship diagram

All 29 collection names are declared in one place, `COLLECTIONS` in
`apps/api/src/infra/db/schema-conventions.ts`, so indexes and scripts cannot drift
from the models. The diagram below shows the teaching and academic-record core; the
peripheral collections are tabulated in section 6.

```mermaid
erDiagram
    USERS ||--o| STUDENT_PROFILES : "has at most one"
    USERS ||--o| FACULTY_PROFILES : "has at most one"
    USERS ||--o{ PASSWORD_RESET_TOKENS : "may request"
    USERS ||--o{ FACULTY_ASSIGNMENTS : "is assigned by"
    USERS ||--o{ AUDIT_LOGS : "acts in"

    DEPARTMENTS ||--o{ PROGRAMMES : "owns"
    DEPARTMENTS ||--o{ COURSES : "owns"
    PROGRAMMES ||--o{ BATCHES : "admits"
    BATCHES ||--o{ SECTIONS : "is divided into"
    PROGRAMMES ||--o{ SECTIONS : "spans"
    ACADEMIC_YEARS ||--o{ ACADEMIC_TERMS : "contains"

    PROG_TERM_OFFERING["course_offerings"] }o--|| PROGRAMMES : "belongs to (via section)"
    COURSES ||--o{ COURSE_OFFERINGS : "is taught as"
    ACADEMIC_TERMS ||--o{ COURSE_OFFERINGS : "runs in"
    SECTIONS ||--o{ COURSE_OFFERINGS : "receives"
    COURSE_OFFERINGS ||--o{ FACULTY_ASSIGNMENTS : "is taught by"
    COURSE_OFFERINGS ||--o{ ENROLMENTS : "enrols"
    STUDENT_PROFILES ||--o{ ENROLMENTS : "is enrolled through"

    COURSE_OFFERINGS ||--o{ ATTENDANCE_SESSIONS : "holds"
    ATTENDANCE_SESSIONS ||--o{ ATTENDANCE_RECORDS : "records one per student"
    STUDENT_PROFILES ||--o{ ATTENDANCE_RECORDS : "receives"

    COURSE_OFFERINGS ||--o{ ASSESSMENT_DEFINITIONS : "defines"
    ASSESSMENT_DEFINITIONS ||--o{ ASSESSMENT_RESULTS : "scores one per student"
    ASSESSMENT_RESULTS ||--o{ ASSESSMENT_RESULT_REVISIONS : "is corrected by"
    STUDENT_PROFILES ||--o{ ASSESSMENT_RESULTS : "receives"

    COURSE_OFFERINGS ||--o| ASSESSMENT_SCHEMES : "resolves scheme from"
    COURSE_OFFERINGS ||--o| ATTENDANCE_POLICIES : "resolves policy from"

    ATTENDANCE_RECORDS ||--o{ CORRECTION_REQUESTS : "may be corrected by"
    ASSESSMENT_RESULTS ||--o{ CORRECTION_REQUESTS : "may be corrected by"

    USERS ||--o{ NOTIFICATIONS : "receives"
    ANNOUNCEMENTS ||--o{ ANNOUNCEMENT_READS : "is read in"
    USERS ||--o{ ANNOUNCEMENT_READS : "reads"
```

Cardinality reading: `||--o{` means one-to-zero-or-many; `||--o|` means
one-to-zero-or-one; `}o--||` means zero-or-many-to-exactly-one. In the diagram above
`course_offerings` is connected to `programmes` only indirectly, through `sections`;
it is drawn as a direct edge for readability and is annotated as such.

### Relationship rules

| Relationship | Cardinality | Enforced by |
| --- | --- | --- |
| `users.email` | unique | unique index `uniq_email` (verified, `user.model.ts`) |
| `student_profiles.enrollmentNumber` | unique | unique index (design intent) |
| `faculty_profiles.employeeCode` | unique | unique index (design intent) |
| offering ↔ section, course, term | exactly one of each | required reference fields (design intent) |
| `(courseOfferingId, studentUserId)` on enrolments | unique | unique compound index (design intent) |
| `(courseOfferingId, date, slot)` on attendance sessions | unique | unique compound index; **still permits several legitimate sessions per day** because the slot is part of the key (design intent) |
| `(sessionId, studentUserId)` on attendance records | unique | unique compound index (design intent) |
| `(assessmentId, studentUserId)` on assessment results | unique | unique compound index (design intent) |
| `(courseOfferingId, type, sequence)` on assessment definitions | unique | unique compound index (design intent) |
| `(scope, scopeRefId)` on attendance policies | unique | unique index `uniq_scope_ref` (verified, `settings.model.ts`) |
| `(scope, scopeRefId)` on assessment schemes | unique | unique index `uniq_scope_ref` (verified, `settings.model.ts`) |

The unique indexes are the **final protection**, not the first. The application
checks for duplicates and returns `DUPLICATE_RECORD` with a field-level issue; the
index exists so that a race between two concurrent writers cannot produce two
records. The error handler translates code `11000` into a `DUPLICATE_RECORD` with
the colliding field path and **without** the index or collection name
(`apps/api/src/infra/http/error-handler.ts`).

## 3. Course definition versus course offering

This is the central modelling decision in the product
(`packages/contracts/src/courses.ts`).

| | Course definition | Course offering |
| --- | --- | --- |
| Collection | `courses` | `course_offerings` |
| Represents | A reusable subject | That subject taught to one section in one term |
| Identity | `CSE201` | An identifier scoped to one term and section |
| Lifetime | Forever; edited rarely | One term |
| Has instructors? | No | Yes, via `faculty_assignments` |
| Has a roster? | No | Yes, via `enrolments` |
| Has attendance? | No | Yes, via `attendance_sessions` |
| Has marks? | No | Yes, via `assessment_definitions` |
| Fields | code, title, credits, type, owning department | course, term, section, mode, credits override, scheme override, policy override |

**Attendance sessions, assessment definitions and results all reference the
offering.** That is what allows the same subject to run in four sections with
independent instructors, rosters and marks while still reporting the subject
identically on every student's record. Storing marks against the course definition
instead would make that impossible without a schema change.

### Worked example

`CSE201 Data Structures` is a course definition: 4 credits, taught by the
Department of Computer Science and Engineering. In Odd Semester 2025 it must run for
two sections of the 2023 intake.

| Record | Collection | Key fields |
| --- | --- | --- |
| `CSE201` | `courses` | code `CSE201`, title "Data Structures", credits 4, department CSE |
| Offering A | `course_offerings` | course `CSE201`, term Odd 2025, section CSE-3A, mode lecture |
| Offering B | `course_offerings` | course `CSE201`, term Odd 2025, section CSE-3B, mode lecture |
| Dr Rao | `faculty_assignments` | offering A, role `primary` |
| Dr Iyer | `faculty_assignments` | offering B, role `primary` |
| Register A | `attendance_sessions` | offering A, 2026-01-08, slot "P2" |
| Register B | `attendance_sessions` | offering B, 2026-01-08, slot "P2" |
| CT-1 A | `assessment_definitions` | offering A, type `ct1`, sequence 1, maxMarks 20 |
| CT-1 B | `assessment_definitions` | offering B, type `ct1`, sequence 1, maxMarks 20 |

Consequences that fall out of the split:

- Dr Rao cancelling his 08:00 class does not affect Dr Iyer's register. Cancellation
  is a property of the **session**, and both sessions exist independently.
- The same student cannot be enrolled twice in offering A, but may legitimately
  appear in both A and B only if the registrar allows cross-section enrolment; the
  unique index is on `(courseOfferingId, studentUserId)`, not on
  `(courseDefinitionId, studentUserId)`.
- Section B may run with a 60 % attendance requirement while section A uses the
  university's 75 %. The override is stored against offering B
  (`attendancePolicyOverrideId`), and policy resolution walks
  offering → programme → institution.
- A student's transcript line for the subject is `CSE201`, because both offerings
  resolve their title and credits from the same course definition.

## 4. Embedding versus referencing

The default is to **reference**. Embedding is used only where the embedded value is
either genuinely part of the parent's identity or is a derived summary that is safe
to recompute.

| Data | Decision | Reasoning |
| --- | --- | --- |
| Attendance record (one student, one session) | **Reference** — separate `attendance_records` collection | Volume. A term with 200 offerings, 60 students each and 45 sessions produces roughly 540 000 records. Embedded arrays would push a single session document toward the 16 MB BSON limit and, worse, make every roster save a read-modify-write of an ever-growing array, which cannot be done atomically without version conflicts. As a separate collection each record is a small, independently indexed document with its own `version` for optimistic concurrency, and a roster save is a bulk upsert rather than an array rewrite. This is also what makes `(sessionId, studentUserId)` a unique index that the database can enforce. |
| Attendance session `counts` (present/absent/late/excused/unmarked) | **Embedded derived summary** | These are counts over the child records, not the records themselves. They are recomputed from MongoDB and are safe to be briefly stale. Embedding them means the attendance list screen renders "38 present, 4 absent" without aggregating child records per row, which would be an N+1 aggregation over the most frequently listed resource. |
| Assessment scheme (`components[]`) on a scheme row | **Embedded subdocument** | A scheme is read as a unit and validated as a unit; the components have no identity or lifecycle of their own. Embedding also gives the immutability property: editing a scheme produces a new version rather than mutating components that published totals already depend on (`apps/api/src/modules/settings/settings.model.ts`, verified). |
| Attendance policy inside `attendance_policies` | **Embedded subdocument** | Same reasoning: read and validated as one closed rule set, no independent lifecycle (verified, `settings.model.ts`). |
| Institutional settings (`institution`, `security`, `retention`, `permissions`) | **Embedded subdocuments in one document** | Read together on almost every request and validated as a unit. Modelled as one document addressed by a fixed `key` rather than a key/value collection, so there is no join and no per-field read. The `key` field makes the singleton explicit and allows a future multi-tenant deployment to store one row per institution without a migration (verified, `settings.model.ts`). |
| Per-account permission overrides (`granted[]`, `revoked[]`) | **Embedded in `users`** | Resolved on every authenticated request; a separate collection would add a lookup to the hottest path. The arrays are bounded by the permission catalogue size, so the document cannot grow without limit (verified, `user.model.ts`). |
| Notification `title`, `body`, `link` | **Embedded payload** | A notification is a self-contained message that must remain readable a week later, after any cache has been evicted and even if the referenced record has since changed state. A reference-only notification would render as an empty shell once the underlying assessment was archived. The reference (`refType`, `refId`) is kept as well, but only for deep linking. |
| Announcement body | **Embedded** | Same reasoning. |
| Announcement read receipts | **Reference** — separate `announcement_reads` | One row per (announcement, user). Unbounded growth in the announcement document, and reads are a high-volume write. |
| Assessment result revision | **Reference** — separate `assessment_result_revisions` | Immutable append-only history that must survive independently of the live row so an institution can answer "what did we show this student, and when did it change?" without relying on an audit log with its own retention (`packages/contracts/src/assessments.ts`). |
| Faculty assignment | **Reference** — separate `faculty_assignments` | Assignment has its own lifecycle (`assignedAt`, `isActive`, ended-with-reason), needs its own unique constraint per role, and is frequently listed and filtered on its own. |
| `namedRef` and `userRef` in DTOs | **Not stored** — resolved at serialisation | `packages/contracts/src/common/dto.ts` defines compact references populated by the serialiser (`apps/api/src/infra/serialisation.ts`). What crosses the wire is not the stored shape. |
| Job payload | **Stored as a redacted `payloadSummary`, not the raw payload** | A job document is listed in an admin screen and read by operators. The raw payload may contain anything a service passed in; only a small, non-sensitive summary is persisted (`packages/contracts/src/jobs.ts`). |

## 5. How history survives academic-term progression

Records are **archived, never deleted**, and every derived figure is recomputable
from the authoritative writes. Concretely:

1. **Structural records carry an archive lifecycle.** `archiveFields` supplies
   `status` (`active` | `archived`), `archivedAt`, `archivedBy` and `archiveReason`
   (`apps/api/src/infra/db/schema-conventions.ts`, verified). Archived records
   remain queryable; list endpoints default to active but accept a status filter
   (`listStructureQuerySchema`).
2. **Offerings are per term, so a new term creates new records rather than mutating
   old ones.** The previous term's offering, its assignments, its register and its
   published marks remain untouched and remain readable through history endpoints.
3. **Enrolment carries its own lifecycle.** `enrolmentStatusSchema` is
   `active | dropped | completed`, with `droppedAt` and `dropReason`. A dropped
   enrolment is preserved; dropping does not delete attendance or marks already
   recorded, because those are historical facts about classes that were held.
4. **Marks corrections are append-only.** `assessment_result_revisions` records
   `previousStatus`, `previousMarks`, `newStatus`, `newMarks`, `reason`, `changedBy`,
   `changedAt` and `wasPublished`. The live row also carries `revisionCount` and
   `lastCorrectionReason`.
5. **Attendance corrections are audited in place and in the log.** A corrected
   record carries `correctedAt`, `correctedBy` and `correctionReason`, and the change
   is written to `audit_logs` with a field-level before/after diff.
6. **The audit log is append-oriented.** There is no update or delete path exposed
   through the API (`packages/contracts/src/audit.ts`).
7. **Policies and schemes are versioned by row, not mutated in place.**
   `assessment_schemes` stores the scheme as an embedded subdocument so that editing
   a scheme produces a new version rather than retroactively changing totals that
   have already been published. In practice a term's offerings point at the scheme
   row current when they were created.
8. **`tokenVersion` versions credentials, not academic data.** It invalidates
   sessions after a password or privilege change; it never touches academic history
   (`apps/api/src/modules/users/user.model.ts`, verified).

**Deletion is genuinely absent, not merely discouraged.** No contract in
`packages/contracts` exposes a DELETE operation for an academic record. The only
hard deletes in the system are operational: expired idempotency keys, expired
password-reset tokens, expired sessions, and completed job records past
`jobRetentionDays`.

## 6. Peripheral collections

| Collection | Purpose | Relationship |
| --- | --- | --- |
| `password_reset_tokens` | Short-lived, single-use reset credentials; only the SHA-256 digest is stored | belongs to `users` |
| `announcement_reads` | One row per (announcement, user) read receipt | joins `announcements` and `users` |
| `notifications` | Durable per-user messages | belongs to `users`; optionally references a record via `refType`/`refId` |
| `correction_requests` | Requests to change a locked attendance record or published mark | references `attendance_records` or `assessment_results` |
| `audit_logs` | Append-only record of consequential actions | references actor and resource by id, preserving `actorRole` even if the account later changes |
| `import_batches` | Durable two-phase CSV import staging: preview, then commit | references a `jobs` document when handed to the worker |
| `jobs` | Authoritative background-job record with lease, attempts, backoff and progress | references the requesting `users` document |

The `import_batches` name is the code's name for what the project brief called
`imports`. There is **no** `idempotency_keys` collection: idempotency records are
Redis keys with a TTL (see [caching-strategy.md](caching-strategy.md) and
`apps/api/src/infra/http/idempotency.ts`, verified). This discrepancy and others are
recorded in [KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).
