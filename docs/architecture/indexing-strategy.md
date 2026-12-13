# Indexing Strategy

**Status:** mixed. Indexes on `users`, `attendance_policies` and `assessment_schemes`
are **verified** against `apps/api/src/modules/users/user.model.ts` and
`apps/api/src/modules/settings/settings.model.ts`. All other indexes are **design
intent**, derived from the query shapes the contracts define. Run
`pnpm db:indexes` (design intent — the script could not be found in the repository)
to create them; `autoIndex` is disabled in production deliberately.

## 1. Principles

1. **Every index exists to serve a named query.** An index without a query is pure
   write cost. The "Serves" column below is not decoration; a future change that
   deletes a query should delete its index.
2. **Equality before range before sort.** A compound index is ordered so that the
   equality predicates come first, then any range predicate, then the sort key. An
   index whose sort key is preceded by a range cannot serve the sort and will force
   an in-memory sort.
3. **Never sort on an unindexed field.** `sortBy` is validated against a per-endpoint
   allow-list (`packages/contracts/src/common/dto.ts`, `sortFieldSchema`) precisely
   because a free-form sort key lets a caller force an in-memory sort of the whole
   collection — a denial-of-service vector, not merely a slow query.
4. **Uniqueness is an integrity control, not a performance one.** The unique indexes
   in section 3 are the last line of defence; the application checks first and the
   index catches the race.
5. **`autoIndex` is off in production.** Index creation on a large collection is a
   deployment step, not something that should happen during a rolling restart
   (`apps/api/src/infra/mongo.ts`, verified).
6. **Multikey indexes cost more.** An index on an array field (`users.roles`) writes
   one index entry per array element, so write amplification scales with array
   length. `roles` is bounded at three values, which is why it is acceptable.

## 2. Index inventory

### 2.1 `users` — verified

| Index | Keys | Type | Serves |
| --- | --- | --- | --- |
| `uniq_email` | `{ email: 1 }` | unique | Sign-in by email; duplicate-account prevention |
| `roles_status` | `{ roles: 1, status: 1 }` | multikey, compound | "All active faculty", "all active administrators" — the administrator account list filtered by role and status |
| `status_created` | `{ status: 1, createdAt: -1 }` | compound | Account list sorted newest-first within a status filter |
| `user_text` | `{ name: "text", email: "text" }` | text, weights `{name: 10, email: 5}` | Free-text account search; the weights make a name match outrank an email match |

**Why this compound order.** `roles_status` puts the array field first because the
role filter is the most selective predicate on that screen and is always present. The
reverse order (`status, roles`) is genuinely worse: `status` has three or four
distinct values, so an index leading with it produces a large candidate set that must
then be filtered on a multikey field. `status_created` leads with the equality
predicate and ends with the descending sort key, so the sort is satisfied by the index
walk and no in-memory sort occurs.

**Cardinality.** `email` is near-unique, which makes `uniq_email` highly selective.
`roles` has three distinct values and `status` four, so both are low-cardinality: a
query filtered on `status` alone would still scan a large fraction of the collection,
which is why every administrator list endpoint is paginated with a bounded
`pageSize` (max 200).

### 2.2 Academic structure

| Collection | Index | Keys | Type | Serves |
| --- | --- | --- | --- | --- |
| `departments` | `uniq_code` | `{ code: 1 }` | unique | Lookup by code; duplicate prevention |
| `departments` | `status_name` | `{ status: 1, name: 1 }` | compound | Department list, active first, alphabetical |
| `programmes` | `uniq_code` | `{ code: 1 }` | unique | Lookup by code (used by CSV import) |
| `programmes` | `department_status` | `{ departmentId: 1, status: 1 }` | compound | Programmes of one department |
| `academic_years` | `uniq_code` | `{ code: 1 }` | unique | Lookup by code |
| `academic_years` | `uniq_current` | `{ isCurrent: 1 }` | partial unique, filter `{ isCurrent: true }` | At most one current year; resolves "this year" in one lookup |
| `academic_terms` | `uniq_year_code` | `{ academicYearId: 1, code: 1 }` | unique | Terms of a year; duplicate prevention |
| `academic_terms` | `uniq_current` | `{ isCurrent: 1 }` | partial unique, filter `{ isCurrent: true }` | At most one current term |
| `academic_terms` | `year_sequence` | `{ academicYearId: 1, sequence: 1 }` | compound | Ordered term list |
| `batches` | `uniq_programme_code` | `{ programmeId: 1, code: 1 }` | unique | Batches of a programme; duplicate prevention |
| `batches` | `programme_admission` | `{ programmeId: 1, admissionYear: -1 }` | compound | Newest intake first |
| `sections` | `uniq_batch_code` | `{ batchId: 1, code: 1 }` | unique | Sections of a batch; duplicate prevention |
| `sections` | `batch_name` | `{ batchId: 1, name: 1 }` | compound | Ordered section list |
| `sections` | `advisor` | `{ advisorFacultyId: 1 }` | sparse | "Sections I advise" |

`academic_structure_tree` returns the whole structure in one payload
(`packages/contracts/src/academic.ts`). It is safe to do so because a university has
tens of programmes, not thousands; the query is a full collection read of each small
collection, and no index makes it meaningfully faster. The endpoint exists to avoid
five sequential round trips per administrator form.

### 2.3 Courses and teaching

| Collection | Index | Keys | Type | Serves |
| --- | --- | --- | --- | --- |
| `courses` | `uniq_code` | `{ code: 1 }` | unique | Lookup by code (CSV import resolves courses by code) |
| `courses` | `department_type_status` | `{ departmentId: 1, courseType: 1, status: 1 }` | compound | Course catalogue filtered by department and type |
| `courses` | `course_text` | `{ code: "text", title: "text" }` | text, weights `{code: 10, title: 5}` | Course search |
| `course_offerings` | `uniq_term_section_course_mode` | `{ termId: 1, sectionId: 1, courseId: 1, mode: 1 }` | unique | Duplicate-offering prevention |
| `course_offerings` | `term_status` | `{ termId: 1, status: 1, createdAt: -1 }` | compound | Offerings of a term, newest first — the default administrator list |
| `course_offerings` | `section_term` | `{ sectionId: 1, termId: 1 }` | compound | "What is this section studying this term?" |
| `course_offerings` | `course_term` | `{ courseId: 1, termId: -1 }` | compound | Offering history of one subject |
| `faculty_assignments` | `uniq_active_role` | `{ courseOfferingId: 1, role: 1 }` | **partial** unique, filter `{ isActive: true }` | At most one active holder per role, while retaining ended assignments as history |
| `faculty_assignments` | `faculty_active` | `{ facultyUserId: 1, isActive: 1 }` | compound | "My teaching assignments" — the faculty dashboard's entry point |
| `faculty_assignments` | `offering_active` | `{ courseOfferingId: 1, isActive: 1 }` | compound | Instructors of one offering |
| `enrolments` | `uniq_offering_student` | `{ courseOfferingId: 1, studentUserId: 1 }` | unique | Duplicate-enrolment prevention; enrolment lookup |
| `enrolments` | `student_status` | `{ studentUserId: 1, status: 1 }` | compound | "My subjects this term" |
| `enrolments` | `offering_status` | `{ courseOfferingId: 1, status: 1 }` | compound | The roster query — the hottest read in the product |

**Why `uniq_active_role` is partial.** A plain unique index on
`{ courseOfferingId, role }` would make it impossible to replace an instructor: the
ended assignment must stay in the collection for history, so a strict uniqueness rule
would block the replacement. The partial filter scopes uniqueness to active rows,
which is exactly the invariant the business rule wants ("only one instructor may hold
each role") without destroying the audit trail.

**Why `offering_status` leads with the offering.** The roster query is
`find({ courseOfferingId, status: "active" })` and is executed on every attendance
marking screen load and every marks grid load. `courseOfferingId` is highly selective
(tens of students out of the collection), so it must lead.

### 2.4 Attendance

| Collection | Index | Keys | Type | Serves |
| --- | --- | --- | --- | --- |
| `attendance_sessions` | `uniq_offering_date_slot` | `{ courseOfferingId: 1, date: 1, slot: 1 }` | unique | Duplicate-session prevention; lookup of one session |
| `attendance_sessions` | `offering_date` | `{ courseOfferingId: 1, date: -1, slot: 1 }` | compound | Session list for an offering, newest first — the default sort |
| `attendance_sessions` | `offering_submission` | `{ courseOfferingId: 1, submissionState: 1 }` | compound | "Sessions still in draft" — the faculty dashboard's pending work |
| `attendance_sessions` | `offering_status` | `{ courseOfferingId: 1, status: 1 }` | compound | Cancelled-session exclusion in reports |
| `attendance_records` | `uniq_session_student` | `{ sessionId: 1, studentUserId: 1 }` | unique | One mark per student per session; roster upsert |
| `attendance_records` | `student_offering` | `{ studentUserId: 1, courseOfferingId: 1 }` | compound | The student's attendance tally for one subject |
| `attendance_records` | `offering_student` | `{ courseOfferingId: 1, studentUserId: 1 }` | compound | The course report: every student's tally for one offering |
| `attendance_records` | `session_status` | `{ sessionId: 1, status: 1 }` | compound | Status distribution for one session |

**Why both `student_offering` and `offering_student` exist.** They are the same two
fields in opposite order, and both are needed. `student_offering` serves the student's
own summary (one student, all their subjects in a term); `offering_student` serves the
course report (one offering, all its students, sorted worst-first). A single index on
`{ studentUserId: 1, courseOfferingId: 1 }` cannot serve a query that filters on
`courseOfferingId` alone, because the leading field would be unconstrained and the
index would be skipped in favour of a collection scan.

**Collection-scan risk.** The student attendance summary aggregates over every
`attendance_records` row for one student across one term. Without
`student_offering`, that query scans the whole collection. At the documented target
scale — roughly 150 000 attendance records — a scan is survivable; at ten times that
it is not, and this is the first index whose absence would be noticed.

**Write amplification.** `attendance_records` is the highest-volume write target in
the product: one document per student per session. Four indexes mean four index
entries per insert. Because a roster save is a bulk upsert, the cost is paid in
batches. If write throughput ever becomes the constraint, `session_status` is the
first candidate for removal — it serves only one report pane and can be answered from
the session's embedded `counts`.

### 2.5 Internal assessment

| Collection | Index | Keys | Type | Serves |
| --- | --- | --- | --- | --- |
| `assessment_definitions` | `uniq_offering_type_sequence` | `{ courseOfferingId: 1, type: 1, sequence: 1 }` | unique | Duplicate-definition prevention |
| `assessment_definitions` | `offering_state` | `{ courseOfferingId: 1, state: 1, assessmentDate: -1 }` | compound | Assessment list filtered by state — "draft assessments" on the faculty dashboard |
| `assessment_definitions` | `offering_date` | `{ courseOfferingId: 1, assessmentDate: -1 }` | compound | Default sort by assessment date |
| `assessment_results` | `uniq_assessment_student` | `{ assessmentId: 1, studentUserId: 1 }` | unique | One outcome per student per assessment; grid upsert |
| `assessment_results` | `student_published` | `{ studentUserId: 1, publishedAt: -1 }` | compound | The student's recent published results |
| `assessment_results` | `assessment_status` | `{ assessmentId: 1, status: 1 }` | compound | Marks-grid completion summary: graded vs `not_graded` |
| `assessment_results` | `offering_student` | `{ courseOfferingId: 1, studentUserId: 1 }` | compound | Per-offering aggregation without a join through definitions |
| `assessment_result_revisions` | `result_changed` | `{ resultId: 1, changedAt: -1 }` | compound | Correction history for one result |
| `assessment_result_revisions` | `student_changed` | `{ studentUserId: 1, changedAt: -1 }` | compound | "What changed on my record?" |
| `assessment_result_revisions` | `assessment_changed` | `{ assessmentId: 1, changedAt: -1 }` | compound | Corrections to one assessment |

**Why `assessment_results` denormalises `courseOfferingId`.** A student's per-offering
internal total needs every result for one offering. Without the denormalised field the
query must first collect the offering's definition ids and then query results with
`$in` over potentially hundreds of ids. The denormalised field turns that into one
range scan. The cost is that a definition moved between offerings (which should never
happen) would leave a stale field; the service must therefore treat
`(assessmentId, courseOfferingId)` as immutable after creation.

**Why `status` is indexed on results but never as a leading field.**
`{ assessmentId: 1, status: 1 }` answers "how many rows are still `not_graded`?" for
one grid. A bare index on `status` would have three distinct values across the entire
collection and would never be selective enough to be chosen.

### 2.6 Communication, audit and operations

| Collection | Index | Keys | Type | Serves |
| --- | --- | --- | --- | --- |
| `announcements` | `state_published` | `{ state: 1, publishedAt: -1 }` | compound | Announcement list, newest published first |
| `announcements` | `audience_scope` | `{ audience: 1, scopeType: 1, scopeId: 1, publishedAt: -1 }` | compound | Audience resolution for a signed-in account |
| `announcements` | `pinned_state` | `{ pinned: -1, state: 1, publishedAt: -1 }` | compound | Pinned-first ordering |
| `announcements` | `expires` | `{ expiresAt: 1 }` | sparse | Expiry sweep |
| `announcement_reads` | `uniq_announcement_user` | `{ announcementId: 1, userId: 1 }` | unique | Read-receipt idempotency |
| `announcement_reads` | `user_read` | `{ userId: 1, readAt: -1 }` | compound | "Read announcements for this user" |
| `notifications` | `user_read_created` | `{ userId: 1, read: 1, createdAt: -1 }` | compound | The inbox and the unread count |
| `notifications` | `user_created` | `{ userId: 1, createdAt: -1 }` | compound | Full notification list |
| `notifications` | `dedupe` | `{ dedupeKey: 1, userId: 1 }` | sparse | Duplicate-delivery suppression |
| `notifications` | `retention` | `{ createdAt: 1 }` | TTL | Retention by `notificationRetentionDays` |
| `correction_requests` | `status_requested` | `{ status: 1, requestedAt: 1 }` | compound | The reviewer inbox — oldest pending first |
| `correction_requests` | `resource` | `{ resourceType: 1, resourceId: 1 }` | compound | Requests against one record |
| `correction_requests` | `requester` | `{ requestedBy: 1, requestedAt: -1 }` | compound | "My correction requests" |
| `audit_logs` | `at` | `{ at: -1 }` | compound | Default audit listing |
| `audit_logs` | `resource_at` | `{ resourceType: 1, resourceId: 1, at: -1 }` | compound | "Everything that happened to this record" |
| `audit_logs` | `actor_at` | `{ actorUserId: 1, at: -1 }` | compound | "Everything this person did" |
| `audit_logs` | `action_at` | `{ action: 1, at: -1 }` | compound | "Every publication", "every failed sign-in" |
| `audit_logs` | `request` | `{ requestId: 1 }` | sparse | Correlate an audit entry with a log line |
| `audit_logs` | `audit_text` | `{ resourceLabel: "text", reason: "text" }` | text | Full-text search across labels and reasons |
| `import_batches` | `kind_created` | `{ kind: 1, createdAt: -1 }` | compound | Import history by kind |
| `import_batches` | `status_created` | `{ status: 1, createdAt: -1 }` | compound | In-progress and failed imports |
| `import_batches` | `expires` | `{ expiresAt: 1 }` | TTL | Preview expiry |
| `jobs` | `claim` | `{ status: 1, runAt: 1, priority: -1 }` | compound | **The worker claim query** |
| `jobs` | `lease` | `{ status: 1, leaseExpiresAt: 1 }` | compound | Recover jobs whose worker died |
| `jobs` | `admin_list` | `{ type: 1, status: 1, createdAt: -1 }` | compound | The jobs admin API |
| `jobs` | `uniq_natural_key` | `{ naturalKey: 1 }` | partial unique | Job idempotency |
| `password_reset_tokens` | `uniq_token_hash` | `{ tokenHash: 1 }` | unique | Reset-token lookup |
| `password_reset_tokens` | `expiry` | `{ expiresAt: 1 }` | TTL | Automatic removal |
| `institutional_settings` | `uniq_key` | `{ key: 1 }` | unique | Singleton read |
| `attendance_policies` | `uniq_scope_ref` | `{ scope: 1, scopeRefId: 1 }` | unique, verified | One policy per scope |
| `attendance_policies` | `status_scope` | `{ status: 1, scope: 1 }` | compound, verified | Policy list by scope |
| `assessment_schemes` | `uniq_scope_ref` | `{ scope: 1, scopeRefId: 1 }` | unique, verified | One scheme per scope |

**Why the job claim index leads with `status`.** The claim is
`findOneAndUpdate({ status: "queued", runAt: { $lte: now } }, ..., { sort: { priority: -1, runAt: 1 } })`.
`status` is an equality predicate with few values, so it leads; `runAt` is the range;
`priority` is the sort. Strictly, the sort key after a range cannot be served by the
index, so the claim walks the queued set in `runAt` order and applies the priority
sort in memory over a bounded candidate set. The queued set is small by construction —
jobs are claimed promptly — so this is acceptable and much cheaper than maintaining a
partial index with a `$lte` bound that changes every second.

**Why the audit indexes all end with `at: -1`.** Every audit query is a filtered
listing sorted newest-first. Ending the compound index with the sort key means the
sort is satisfied by the index walk. An audit index that omitted `at` would force an
in-memory sort on the collection that grows fastest.

**Why `audit_logs` has no retention TTL index by default.** `auditLogRetentionDays`
defaults to 1825 (five years) and `0` disables purge. Archival is an explicit
administrative operation, not an automatic deletion; adding a TTL index would make
retention silent and irreversible. The purge, when configured, is performed by a
`maintenance` job that reports how many entries it removed.

## 3. Integrity indexes

These exist to make an inconsistent state impossible, not to make a query fast. They
are the **final protection** behind an application-level check.

| Index | Collection | Invariant |
| --- | --- | --- |
| `uniq_email` (verified) | `users` | Two accounts cannot share an email address |
| `enrollmentNumber` unique | `student_profiles` | Two students cannot share an enrolment number |
| `employeeCode` unique | `faculty_profiles` | Two faculty members cannot share an employee code |
| `uniq_offering_student` | `enrolments` | A student cannot be enrolled twice on one offering |
| `uniq_offering_date_slot` | `attendance_sessions` | One session per offering per date per slot — and, because the slot is part of the key, several legitimate sessions per day |
| `uniq_session_student` | `attendance_records` | One mark per student per session |
| `uniq_assessment_student` | `assessment_results` | One outcome per student per assessment |
| `uniq_offering_type_sequence` | `assessment_definitions` | One definition per offering per type per sequence |
| `uniq_scope_ref` (verified) | `attendance_policies`, `assessment_schemes` | One policy or scheme per scope — a duplicate would make the resolved value depend on document order |
| `uniq_active_role` (partial) | `faculty_assignments` | One active instructor per role per offering, without destroying history |

A unique-index violation is translated into `DUPLICATE_RECORD` with the colliding
field path and **without** the index or collection name
(`apps/api/src/infra/http/error-handler.ts`, verified).

## 4. Write-amplification trade-offs

| Collection | Indexes | Write cost | If it must be reduced |
| --- | --- | --- | --- |
| `attendance_records` | 4 | Highest-volume collection; 4 index entries per insert | Drop `session_status`; its report can be answered from the session's embedded `counts` |
| `audit_logs` | 6 + text | Append-only and growing; a text index is the most expensive to maintain | Drop the text index and restrict search to indexed fields; the text index serves one administrative search box |
| `notifications` | 4 + TTL | Bulk fan-out writes thousands at once | Drop `user_created`; the `user_read_created` prefix serves the same access path with a redundant predicate |
| `assessment_results` | 4 | One row per student per assessment | Drop `offering_student` and aggregate through definitions instead — cheaper writes, more expensive student views |
| `users` | 4 | Low volume; write cost is irrelevant | — |

Two general rules apply when this list is revisited:

1. **Measure before removing.** `db.collection.stats()` and the slow-query log are the
   evidence. Removing an index that a dashboard depends on converts a write problem
   into a latency problem that is harder to attribute.
2. **A covered query is worth an extra index.** If a query returns only indexed fields,
   MongoDB can answer it without touching documents. This is why `counts` is embedded
   on the session: the attendance list needs counts and no document fetch.

## 5. Multi-tenancy note

The product is single-institution. The key layout and the scope model were chosen so
that a second institution is additive rather than a rewrite — `institutional_settings`
is addressed by a `key`, and policies and schemes are scoped — but **no index in this
document is a tenant-partitioned index**, and no collection carries a tenant
discriminator. A future multi-tenant deployment must add the discriminator as the
leading field of every index in this document, which is a migration rather than a
configuration change.
