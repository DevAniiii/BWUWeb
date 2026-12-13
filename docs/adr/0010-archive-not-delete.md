# 0010 — Academic records are archived, never deleted

## Status

Accepted

## Date

2026-12-13

## Context

The product records institutional facts: a class was held and a student was absent; a
student was enrolled on an offering; a mark was awarded and published. These are not
user-generated content that a user may wish to remove. They are the academic record, and
they will be asked about years later — by a student disputing eligibility, by an
examination committee, by an auditor, and by the institution's own reporting.

At the same time, administrators need to remove things from view. A department that no
longer exists should not appear in a picker. A section that was created by mistake should
not clutter a list. A duplicate enrolment created by a bad import must be corrected.

The naive answer is a delete. In this domain it is wrong for several reasons:

- **Deleting a department would orphan or cascade to its programmes, courses, offerings,
  enrolments, sessions and marks.** A cascade would destroy history; an orphan would leave
  referential integrity broken, because MongoDB has no foreign keys to prevent it.
- **A student's progression between terms depends on the previous terms existing.** A
  transcript-length history requires that last year's offering, register and marks remain
  readable.
- **Deleting a record destroys the evidence of what happened.** If an attendance record is
  deleted, there is nothing to correct, nothing to explain and nothing to audit.
- **The audit log is itself append-only.** An audit entry whose subject no longer exists
  is much less useful.

## Decision

**Academic and structural records are archived, never deleted.** A shared `archiveFields`
group supplies the lifecycle, and no delete path is exposed for an academic record.

| Element | Decision |
| --- | --- |
| Lifecycle fields | `status` (`active` \| `archived`), `archivedAt`, `archivedBy`, `archiveReason` |
| Reusable definition | `archiveFields` in `apps/api/src/infra/db/schema-conventions.ts` |
| HTTP verb | `DELETE` is used for the **archive** operation, with a mandatory reason |
| Default filtering | List endpoints default to active records and accept an explicit status filter |
| Child records | Retained. Archiving a parent does not remove its children, and existing references keep resolving |
| Enrolment | Uses its own lifecycle: `active`, `dropped`, `completed`, with `droppedAt` and `dropReason` |
| Marks correction | Append-only `assessment_result_revisions`; the live row is corrected, never removed |
| Policy and scheme rows | Archived so the next scope in the cascade applies |
| What *is* deleted | Only operational ephemera: expired idempotency keys, expired password-reset tokens, expired sessions, and completed job records past `jobRetentionDays` |
| Administrative purge | Available for a genuine legal requirement, audited, and not exposed as a routine route |

The API reflects this: `DELETE /api/v1/departments/:id` archives. There is no route that
removes an academic record.

## Consequences

### Positive

- **Referential integrity has a strategy without foreign keys.** Because a referenced
  record is never removed, a reference cannot dangle. Archiving is the mechanism that
  substitutes for `ON DELETE RESTRICT`.
- **History survives term progression and structural change.** A department can be
  retired and its courses, offerings, registers and marks remain readable and reportable.
- **A correction has an address.** The unit of change is "correct this record", with a
  reason and a revision, rather than "delete this mistake and create another".
- **The audit log stays meaningful.** Every entry still resolves to a record.
- **Accidental deletion is structurally impossible through the API.** The route does not
  exist, so the failure mode is absent rather than merely discouraged.
- **Reporting over many years is possible.** Cohort outcome analysis, shortage trends and
  an examination committee's questions all need the older records to be present.
- **Restoring a backup is less frightening.** There is no class of data that was
  intentionally and irrecoverably removed since the last backup, apart from ephemera.

### Negative

- **Collections grow monotonically.** `attendance_records` in particular is the
  highest-volume collection and nothing in it is ever removed. Storage and index size grow
  with every term, permanently.
- **Queries must filter on status.** Every list endpoint must exclude archived records by
  default, and a query that forgets to will show a retired department in a picker. This is
  a recurring source of small bugs and is worth a shared query helper.
- **A unique index can be blocked by an archived record.** If a section's code is unique
  per batch, archiving the section and creating a new one with the same code would fail
  unless the uniqueness rule accounts for status. This has to be decided per index:
  either the constraint is on `(parentId, code)` across both statuses, or it is a partial
  unique index scoped to active rows the way `faculty_assignments.uniq_active_role` is.
- **"Archived" is not "anonymised".** A student who exercises a right to erasure cannot be
  satisfied by archiving. That is a legal question the institution must answer, and the
  product's position — stated in
  [../architecture/security-model.md](../architecture/security-model.md) — is that the
  register is an institutional record rather than merely the student's own data, and that
  anonymisation is a separate, explicitly audited operation rather than a delete.
- **Storage cost is unavoidable.** No automatic pruning is possible for the academic
  collections. Retention settings exist only for audit logs, notifications, jobs and
  idempotency records.
- **An archived record can still be referenced, which can be confusing.** Archiving a
  course offering does not remove it from a student's history, and it should not; but a
  user must understand that "archived" means "not offered any more", not "did not happen".

## Alternatives considered and why rejected

### Hard delete with cascade

Rejected. A cascade destroys the academic record, which is the one thing the product must
not do. It would also make an accidental `DELETE` unrecoverable, and it removes the
evidence an audit log refers to.

### Hard delete with `ON DELETE RESTRICT` semantics — refuse if referenced

Rejected as an incomplete answer. It protects integrity but not history: a department with
no current offerings but a decade of past ones could never be removed from a picker, and
the administrator's actual need — "stop showing me this" — would be unmet. Archiving
satisfies both the integrity requirement and the operational need.

### A `deletedAt` soft-delete flag with no reason or actor

Rejected as archiving without accountability. `archivedBy` and `archiveReason` are part of
the decision because "why did this disappear?" is a question the next maintainer and the
institution will both ask. A bare flag also tends to be applied inconsistently, with some
queries filtering it and others not.

### Keeping archived records in a separate collection

Rejected. It would require every read path to know about two collections, and every
reference to decide which one to resolve against. A status field on one collection with an
index is simpler and keeps references resolvable by id.

### Deleting only if the record is unreferenced *and* recent

Rejected as a rule with no clear boundary. "Recent enough to delete" is exactly the period
during which a correction is most likely to be needed.

### Retention-based automatic purging of attendance records

Rejected. Attendance feeds eligibility decisions, and an institution may need to answer
questions about a cohort years after graduation. A purge window would silently create a
period for which the register does not exist, and no one would know until it was asked
about.

### Anonymising instead of archiving when a student leaves

Rejected as the default, and available as a separate decision. Removing the identity from
a register falsifies the register: the class still happened and still had that many
students. Anonymisation is a legitimate response to a specific legal obligation, and it
must be an explicit, audited, institution-level decision rather than a routine operation.
