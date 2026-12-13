# Authorization

**Status:** the permission catalogue, role defaults and resolution precedence are
**verified** against `packages/contracts/src/common/permissions.ts` and its test
suite. The two-layer model is documented there as doctrine. The resource-scope
implementations live in services that could not be found in the repository at the
time of writing, so the per-role scope rules below are **design intent** and are the
part a reviewer must check first.

## 1. Two layers, both required

```mermaid
flowchart TD
    R["Request"] --> S["Session: resolved permission set"]
    S --> L1{"Layer 1 — permission check<br/>may this account attempt<br/>this kind of action?"}
    L1 -->|no| D1["403 PERMISSION_DENIED"]
    L1 -->|yes| L2{"Layer 2 — resource-scope check<br/>…on this course offering,<br/>student or section?"}
    L2 -->|no| D2["403 SCOPE_DENIED"]
    L2 -->|yes| OK["Service performs the operation"]

    style L2 fill:#fff4e6
```

- **Layer 1 answers "may this account attempt this action?"** It is a set membership
  test against the resolved permission list. It is the same for every record of that
  type, so it is safe to evaluate in a route guard.
- **Layer 2 answers "…on this specific record?"** A faculty member holds
  `assessment:result:publish` but may only publish assessments belonging to offerings
  they are assigned to teach. Layer 2 must be evaluated **in the service**, because a
  route guard knows the path, not the record.

The permission catalogue states this explicitly: *"Resource-scope checks (implemented
in the API services, never here) … Failing to check the second layer is the classic
broken-access-control bug, so the two are deliberately separate and both are
required."*

Three rules follow, and they are the ones most often broken in review:

1. **Resource scope is enforced in services, never in route guards and never in the
   UI.** The web client uses `hasPermission` only to decide what to render.
2. **Both layers are checked on every request, including a cache hit.** A cached
   dashboard never bypasses authorisation; the cache is consulted after the guards.
3. **A scope denial does not confirm the record exists.** `scopeDenied()` returns a
   deliberately vague message, because telling an unauthorised caller that a record
   exists but belongs to someone else leaks the existence of academic records
   (`apps/api/src/infra/errors/app-error.ts`).

`SCOPE_DENIED` and `PERMISSION_DENIED` are separate codes with the same HTTP status
(403), so the client can distinguish "ask for a different account" from "ask an
administrator for this capability" and the logs can distinguish a misconfiguration
from an intrusion attempt.

## 2. Permission matrix

All 40 permissions, grouped as `PERMISSION_CATALOGUE` groups them. `Y` is a default
grant; `—` is a default denial. The defaults are the shipped product defaults; an
institution may override the role bundles through
`institutional_settings.permissions`, and an individual account may carry grants and
revocations on top.

| Group | Permission | Student | Faculty | Admin |
| --- | --- | --- | --- | --- |
| Academic structure | `academic:structure:read` | Y | Y | Y |
| Academic structure | `academic:structure:manage` | — | — | Y |
| Courses | `course:read` | Y | Y | Y |
| Courses | `course:manage` | — | — | Y |
| Courses | `offering:read` | Y | Y | Y |
| Courses | `offering:manage` | — | — | Y |
| Courses | `assignment:read` | — | Y | Y |
| Courses | `assignment:manage` | — | — | Y |
| Courses | `enrolment:read` | — | Y | Y |
| Courses | `enrolment:manage` | — | — | Y |
| Attendance | `attendance:read:self` | Y | — | Y |
| Attendance | `attendance:read:any` | — | Y | Y |
| Attendance | `attendance:session:create` | — | Y | Y |
| Attendance | `attendance:session:cancel` | — | Y | Y |
| Attendance | `attendance:record:write` | — | Y | Y |
| Attendance | `attendance:record:correct` | — | Y | Y |
| Attendance | `attendance:export` | — | Y | Y |
| Internal assessment | `assessment:read:self` | Y | — | Y |
| Internal assessment | `assessment:read:any` | — | Y | Y |
| Internal assessment | `assessment:define` | — | Y | Y |
| Internal assessment | `assessment:result:write` | — | Y | Y |
| Internal assessment | `assessment:result:publish` | — | Y | Y |
| Internal assessment | `assessment:result:unpublish` | — | — | Y |
| Internal assessment | `assessment:result:correct` | — | — | Y |
| Internal assessment | `assessment:export` | — | Y | Y |
| Communication | `announcement:read` | Y | Y | Y |
| Communication | `announcement:manage` | — | Y | Y |
| Accounts | `user:read` | — | Y | Y |
| Accounts | `user:manage` | — | — | Y |
| Accounts | `user:import` | — | — | Y |
| Reporting | `report:read` | — | Y | Y |
| Reporting | `report:export` | — | Y | Y |
| Reporting | `correction:request` | — | Y | Y |
| Governance | `correction:review` | — | — | Y |
| Governance | `audit:read` | — | — | Y |
| Governance | `settings:read` | Y | Y | Y |
| Governance | `settings:manage` | — | — | Y |
| Governance | `permission:manage` | — | — | Y |
| Operations | `job:read` | — | — | Y |
| Operations | `job:manage` | — | — | Y |

Counts: student 7, faculty 23, admin 40. The administrator bundle is defined as
`PERMISSIONS` itself, so a newly added permission cannot be silently omitted from the
administrator role — a test asserts exactly this.

### Decisions worth noting

| Decision | Reasoning |
| --- | --- |
| Students hold no `*:write` permission at all | A student cannot record attendance, grade anything, manage accounts or read the audit log. The test suite asserts this explicitly rather than trusting the table. |
| Students hold `settings:read` | They must be able to see the attendance requirement that applies to them and the shortage message, otherwise "you are short" is unexplainable. |
| Faculty hold `assessment:result:publish` but not `assessment:result:unpublish` | Publication is the faculty member's job and is reversible only through the correction workflow. Withdrawing a publication is an administrator action because it retracts something students have already seen. |
| Faculty hold `attendance:record:correct` but not `assessment:result:correct` | Attendance can be corrected directly inside the correction window by the person who recorded it, which is where transcription errors occur. Correcting a published mark goes through an administrator, because the mark was already visible and the correction is a matter of record. |
| Faculty hold `announcement:manage` | Faculty routinely post notices to their own sections. Scope (layer 2) restricts them to the audience they may target. |
| Faculty hold `user:read` but not `user:manage` | A faculty member needs to see the roster; they must not be able to create or suspend accounts. |
| `correction:request` is in the Reporting group and `correction:review` in Governance | Raised by teaching staff, decided by administration. The group separation makes the workflow boundary visible in the permission picker. |
| No permission is implied by another | `attendance:read:any` does not imply `attendance:read:self`, and `assessment:result:write` does not imply `assessment:define`. Handlers request exactly what they need, so an over-broad handler is visible as an over-broad requirement. |

## 3. Resolution precedence

```mermaid
flowchart LR
    A["Role bundle<br/>DEFAULT_ROLE_PERMISSIONS[role]<br/>or institutional override"] --> B["Institutional role overrides<br/>institutional_settings.permissions"]
    B --> C["Per-account grants<br/>users.permissionOverrides.granted"]
    C --> D["Per-account revocations<br/>users.permissionOverrides.revoked"]
    D --> E["Effective permission set<br/>stored in the session record"]
```

Verified rules from `resolvePermissions`:

1. The role bundle is applied first.
2. Institutional role overrides replace the bundle when supplied.
3. Per-account `granted` additions are applied.
4. Per-account `revoked` removals are applied **last and always win**. Suspending one
   individual's capability therefore never requires inventing a new role.
5. **Unknown strings are ignored, not trusted.** A payload containing
   `"admin:everything"` cannot add a permission that does not exist.
6. A permission that is both granted and revoked is rejected at validation time by
   `permissionOverridesSchema`, so the ambiguity never reaches storage.

The resolved set is stored in the session record. A change to the role bundle or the
account's overrides therefore takes effect at the next sign-in; an urgent change is
made effective immediately by bumping `tokenVersion`, which invalidates the session
outright. See [authentication.md](authentication.md).

## 4. Resource-scope rules per role

These are the layer-2 rules. Each is evaluated inside a service, after the permission
check, and each returns `SCOPE_DENIED` on failure.

### 4.1 Student

| Resource | Rule |
| --- | --- |
| Own profile | `studentUserId === auth.userId`. No student may read another student's profile. |
| Own attendance summary and history | Rows only where the student is the subject. The service selects by `studentUserId` from the session, never from a query parameter. |
| Own assessment results | Only rows for assessments in `published` state, **and** re-checked at read time even on a cache hit. |
| Own enrolments and offerings | Only offerings the student has an active enrolment on, plus the course definition's public catalogue fields. |
| Announcements | Only announcements whose `audience` includes `students` or `institution` **and** whose scope contains the student (their department, programme, batch, section or an enrolment's offering), not expired unless the caller explicitly asks. |
| Notifications | Only rows where `userId === auth.userId`. |
| Classmates' data | **Never.** A roster listing is not exposed to students; group or peers' marks are never returned. |

### 4.2 Faculty

The central rule: **a faculty member's authority is derived from an active
`faculty_assignments` row for the offering in question.** There is no faculty-wide
read of the institution's attendance.

| Resource | Rule |
| --- | --- |
| Attendance sessions of an offering | `faculty_assignments` has an active row for `(courseOfferingId, auth.userId)`. |
| Create or cancel a session | Same, plus `attendance:session:create` / `:cancel`. |
| Read or write attendance records | Same offering assignment. A record is reachable only through its session, and the session through its offering. |
| Correct an attendance record | Same offering assignment, plus the session must not be locked. Beyond `correctionWindowHours` the record is locked and a correction request is required. |
| Assessment definitions of an offering | Same offering assignment. |
| Enter marks | Same offering assignment; the student must have an active enrolment on that offering. |
| Publish results | Same offering assignment, plus `assessment:result:publish`. A co-faculty member may publish; the action is audited with the actor. |
| Correct a published mark | **Not permitted directly.** Faculty raise a `correction_requests` row; only an administrator with `assessment:result:correct` writes the change. |
| Export attendance or marks | Same offering assignment, and the export is scoped to that offering rather than to the institution. |
| Reports | `report:read` scoped to offerings they are assigned to, or to their department when they hold a departmental role. A faculty member cannot produce an institution-wide report. |
| Read a student profile | `user:read` scoped to students with an active enrolment on one of their offerings. A faculty member cannot browse the student roll of a subject they do not teach. |
| Announcements | `announcement:manage` scoped so they may target only offerings, sections and batches they are responsible for — not the institution. |
| Audit log | Not permitted; faculty do not hold `audit:read`. Their own actions remain visible to them through the record's correction history. |
| Attendance history of a student across subjects | Not permitted. They see that student only inside their own offering. |

### 4.3 Administrator

| Resource | Rule |
| --- | --- |
| Institution-wide read | All resources in the catalogue. |
| Academic structure | `academic:structure:manage` for create, edit and archive, plus `course:manage`, `offering:manage`, `assignment:manage`, `enrolment:manage`. |
| Any attendance or marks | `attendance:read:any`, `assessment:read:any`, including records belonging to any offering. |
| Publication withdrawal | `assessment:result:unpublish`, with a mandatory reason. |
| Mark correction | `assessment:result:correct`, always recorded in `assessment_result_revisions` in addition to the audit log. |
| Correction review | `correction:review`. `reviewCorrectionRequestSchema` requires a `reviewNote` for both approval and rejection. |
| Audit | `audit:read` over the whole log. |
| Settings and permissions | `settings:manage`, `permission:manage`. |
| Jobs | `job:read`, `job:manage`. |
| Self-restriction | An administrator correcting their own previously entered mark is permitted but fully audited. There is no second-approver rule in this release; see [KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md). |

## 5. Worked examples

### 5.1 The faculty assignment restriction

**Setup.** Dr Rao teaches offering A (`CSE201`, section CSE-3A, Odd 2025) as
`primary`. Dr Iyer teaches offering B (`CSE201`, section CSE-3B, Odd 2025) as
`primary`. Both hold the full faculty permission bundle, including
`attendance:record:write` and `assessment:result:publish`.

**Request.** Dr Rao sends
`PUT /api/v1/attendance/sessions/<session-of-offering-B>/records`.

| Step | Evaluation | Result |
| --- | --- | --- |
| 1. Session | Valid session; `permissions` includes `attendance:record:write` | pass |
| 2. Permission check | `hasPermission(session.permissions, "attendance:record:write")` | pass |
| 3. Resource-scope check | Resolve the session's `courseOfferingId` = offering B; query `faculty_assignments` for `(offering B, Dr Rao, isActive: true)` | **no row** |
| 4. Outcome | `scopeDenied()` | `403 SCOPE_DENIED`, message "You do not have access to this record" |

Note what did **not** happen: the response does not say "offering B exists and is
taught by someone else". An unauthorised caller learns nothing about the existence of
the record. The blocked attempt is logged at debug with the actor, the offering and
the request id, so a pattern of attempts is visible in the log without being visible
to the caller.

**Contrast.** The same request against a session of offering A passes both layers and
is written. If Dr Rao held a per-account revocation of `attendance:record:write`, step
2 would fail with `PERMISSION_DENIED` **before** the offering was even resolved, so
the response does not reveal which offerings he teaches.

### 5.2 The student reading a mark that is not published

**Setup.** A faculty member has entered CT-1 marks for offering A but has not
published the assessment. The dashboard cache was populated earlier, while a previous
assessment was published.

**Request.** Student S sends `GET /api/v1/dashboard/student`.

| Step | Evaluation | Result |
| --- | --- | --- |
| 1. Session | Valid; `assessment:read:self` present | pass |
| 2. Permission check | `hasPermission(..., "assessment:read:self")` | pass |
| 3. Scope check | The service selects results by `studentUserId` from the session only. No parameter can widen it. | pass, scoped to S |
| 4. Cache read | Version counters read, value read from Redis | hit |
| 5. **Revalidation** | `revalidate(cached)` re-checks the publication state of every assessment whose mark appears in the cached payload | **Publication no longer holds** |
| 6. Outcome | The entry is discarded, `revalidationsFailed` is incremented, and the loader runs against MongoDB with `includeUnpublished: false` | The unpublished mark is absent |

This is why the cache cannot leak a mark. The `revalidate` callback is not an
optimisation; it is the correctness mechanism for the one value where a stale read is
an academic-integrity failure rather than a cosmetic delay. The loader itself also
filters on publication, and the query filters on publication, so there are three
independent opportunities for the mark to be excluded and none for it to appear.

### 5.3 A faculty member raising a correction request

**Setup.** Dr Iyer notices that a student was marked absent on a class the student
attended. The session was submitted 96 hours ago and
`correctionWindowHours` is 72, so the record is locked.

| Step | Evaluation | Result |
| --- | --- | --- |
| 1. Permission | `correction:request` | pass |
| 2. Scope | Dr Iyer teaches the offering | pass |
| 3. Record state | The session is locked | The direct-correction path is closed; `RECORD_LOCKED` is returned by that path |
| 4. Action | A `correction_requests` row is written with `resourceType: "attendance_record"`, the current value in `context`, the proposed value in `proposedValue`, and a free-text `reason` | `201` |
| 5. Audit | `correction.requested` is appended with the actor, the record and the request id | — |
| 6. Review | An administrator with `correction:review` approves with a `reviewNote` | The change is applied, `appliedAt` is set, the record's `version` is incremented, `correctedBy` and `correctionReason` are written |
| 7. Audit and notification | `correction.approved` is appended and a `correction_update` notification is queued for the requester | — |

A rejection writes `correction.rejected` with the note and changes nothing. A
withdrawal by the requester writes `correction.withdrawn`. All four transitions are in
the fixed audit catalogue, so the workflow is reconstructible from the log alone.

## 6. Where authorisation is implemented

| Concern | Location | Status |
| --- | --- | --- |
| Permission catalogue, defaults, precedence, predicates | `packages/contracts/src/common/permissions.ts` | verified |
| Permission-check middleware | Route guard layer | design intent |
| Resource-scope checks | Module services | design intent |
| `SCOPE_DENIED` / `PERMISSION_DENIED` helpers | `apps/api/src/infra/errors/app-error.ts` | verified |
| Resolved set carried in the session | `apps/api/src/infra/session/session-store.ts` | verified |
| Client-side rendering decisions | `hasPermission` in the shared package, used for display only | verified as a pure function |

The absence of the middleware and the scope helpers is the most important gap in this
document: the *rules* are fully specified and the *primitives* exist, but the
enforcement points could not be verified. See
[KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).
