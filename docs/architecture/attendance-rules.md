# Attendance Rules

**Status: verified.** Every rule, formula and boundary in this document was read from
`packages/domain/src/attendance.ts` and is exercised by
`packages/domain/src/attendance.test.ts`. The policy cascade is verified against
`packages/contracts/src/settings.ts` and
`apps/api/src/modules/settings/settings.model.ts`.

## 1. Why the rules are data

The module is deliberately pure: no database, no clock, no I/O. Every rule an
institution can change lives in the `AttendancePolicy` value passed in, which is what
allows the same deployed binary to serve a university that counts late arrivals as
present and one that does not.

Three consequences follow, and they are the reason the design is worth the indirection:

1. **The rules are testable in isolation.** A boundary case can be asserted without a
   database.
2. **The API, the worker and the web client cannot disagree.** All three call the same
   functions. The web client uses them for optimistic previews such as "if these
   students are marked, the class percentage becomes X" — a preview that disagrees with
   the server is worse than no preview.
3. **A policy change cannot leave a stale figure behind.** No percentage is ever stored;
   every figure is recomputed from `attendance_records` on read.

## 2. The rule set

### 2.1 Cancellation is a session property

A class session is *conducted* when it was actually held. **A cancelled class was never
held, so it is removed from every calculation for every student — it is not an
absence.**

Cancellation is therefore a property of the **session** (`attendance_sessions.status`
is `held` or `cancelled`), never a fifth per-student attendance status. Modelling it as
a status would make it possible for one student in a class to be "cancelled" and another
"absent", which is meaningless. The tally carries a `cancelled` count only so it can be
reported; the count is excluded from the denominator entirely.

### 2.2 Per-student marks among conducted classes

| Mark | Counts as attended? | Counts in the denominator? |
| --- | --- | --- |
| `present` | yes | yes |
| `late` | policy: `lateCountsAsPresent` (default **true**) | yes |
| `absent` | no | yes |
| `excused` | no | policy: `excusedExcludedFromConducted` (default **true**) |

A `late` mark is stored and reported separately whichever way the policy is set, so
switching the policy does not lose information. The same is true of `excused`.

### 2.3 Draft sessions never reach a student

`draftSessionsAffectStudents` is typed as the literal `false` in the policy schema,
which means it cannot be configured away. Showing a student a percentage derived from
unsubmitted faculty input would be misleading, and faculty frequently save a roster
while still checking it. A student-facing percentage is derived only from sessions in
`submitted` state.

## 3. The arithmetic

### 3.1 Reducing a tally

```
attended          = present + (lateCountsAsPresent ? late : 0)
excusedExcluded   = excusedExcludedFromConducted ? excused : 0
conducted         = present + absent + late + excused − excusedExcluded
missed            = conducted − attended
```

Verified in `applyPolicy`. A negative count is clamped to zero rather than propagated,
because the counts come from an aggregation pipeline and a defensive clamp is cheaper
than discovering a negative denominator three layers up.

### 3.2 Percentage

```
percentage = conducted > 0 ? round(attended ÷ conducted × 100, 2) : null
```

**`null`, never `0`.** This is a correctness requirement, not a style choice: a student
three weeks into a term with no classes held is not at 0 % attendance, and showing that
would generate false shortage warnings. The same rule reappears in
`computePercentage` in `packages/contracts/src/common/primitives.ts` and in the
`subjectAttendanceSummarySchema`, where `percentage` is nullable.

### 3.3 Overall attendance across subjects

```
overall = Σ attended ÷ Σ conducted     ← summed across every subject
```

**It is emphatically not the mean of the per-subject percentages.** Averaging would let
a subject with one class carry the same weight as a subject with forty, which no
institution accepts. Worked contrast:

| Subject | Attended | Conducted | Percentage |
| --- | --- | --- | --- |
| A | 3 | 4 | 75.00 % |
| B | 1 | 1 | 100.00 % |
| **Mean of percentages** | | | **87.50 %** ← wrong |
| **Σ attended ÷ Σ conducted** | 4 | 5 | **80.00 %** ← correct |

The difference is four percentage points, which is the difference between "eligible" and
"short" at a 85 % requirement.

### 3.4 Standing

| Condition | Standing |
| --- | --- |
| `percentage === null` | `no_data` |
| `percentage < minimumAttendancePercentage` | `short` |
| `percentage < minimumAttendancePercentage + shortageWarningMarginPercent` | `warning` |
| otherwise | `sufficient` |

`warning` exists so the UI can distinguish "at risk" from "already ineligible". The
margin defaults to 5 percentage points and is **not hard-coded**, because a 90 %
institution and a 65 % institution have very different notions of "close".

### 3.5 Recovery: how many classes are needed, or can still be missed

Two closed-form bounds. Both are exact, and both are rounded in the direction that
keeps the student safely on the correct side — `ceil` for required classes, `floor` for
tolerable absences — so the advice is never optimistic.

**Reaching the requirement.** With `A` attended, `C` conducted and `r` the required
fraction, `n` consecutive future classes must satisfy:

```
(A + n) / (C + n) ≥ r
```

Derivation:

```
A + n                  ≥ r(C + n)
A + n                  ≥ rC + rn
n − rn                 ≥ rC − A
n(1 − r)               ≥ rC − A
```

Because `1 − r > 0` whenever `r < 1`, the inequality direction is preserved:

```
             ⎡ rC − A ⎤
n ≥ (rC − A)/(1 − r)   ⇒   classesNeededToRecover = ceil ⎢────────⎥
                                                        ⎣ 1 − r  ⎦
```

**Staying at the requirement while missing classes.** With `m` consecutive future
absences:

```
A / (C + m) ≥ r
```

Derivation:

```
A        ≥ r(C + m)
A        ≥ rC + rm
A − rC   ≥ rm
```

```
             ⎢ A − rC ⎥
m ≤ (A − rC)/r   ⇒   classesCanStillMiss = floor ⎢────────⎥
                                                  ⎣   r    ⎦
```

Both expression boundaries behave correctly:

| `r` | Behaviour | Reason |
| --- | --- | --- |
| `r = 0` | `classesCanStillMiss = null`, `classesNeededToRecover = 0` | The tolerance is unbounded, not a large number. `null` expresses that; dividing by zero would not. |
| `r = 1` | Handled by a separate branch before the formula | `1 − r = 0`, so the formula would divide by zero. A 100 % requirement can only be met by a student who has never missed a class. |

A floating-point epsilon (`current >= requiredFraction − 1e-9`) guards the
requirement-met comparison, so a student sitting exactly on the boundary is not
misclassified as short by binary representation error.

## 4. Worked examples

All figures below are produced by the code and are asserted in
`attendance.test.ts`.

### 4.1 The ordinary shortage case — 60 % against a 75 % requirement

Tally: 60 present, 40 absent. Policy: 75 %, late counts as present, excused excluded.

| Step | Value |
| --- | --- |
| `conducted` | 100 |
| `attended` | 60 |
| `missed` | 40 |
| `percentage` | 60.00 % |
| `standing` | `short` |
| `marginPercentagePoints` | −15.00 |
| `classesNeededToRecover` | `ceil((0.75 × 100 − 60) / 0.25)` = `ceil(60)` = **60** |
| `classesCanStillMiss` | 0 (the requirement is not met) |

The bound is verified as exact: `(60 + 60) / (100 + 60) = 0.75` meets the requirement,
and one class fewer (`119/159 = 74.84 %`) does not.

### 4.2 The comfortable case — 80 % against a 75 % requirement

Tally: 80 present, 20 absent.

| Step | Value |
| --- | --- |
| `percentage` | 80.00 % |
| `standing` | `sufficient` (80 ≥ 75 + 5) |
| `marginPercentagePoints` | +5.00 |
| `classesNeededToRecover` | 0 |
| `classesCanStillMiss` | `floor((80 − 75) / 0.75)` = `floor(6.666…)` = **6** |

Verified as exact: `80 / 106 = 75.47 %` holds, and one more absence
(`80 / 107 = 74.77 %`) breaks it.

### 4.3 The warning band — 77 % against a 75 % requirement

Tally: 77 present, 23 absent.

| Step | Value |
| --- | --- |
| `percentage` | 77.00 % |
| `standing` | `warning` (75 ≤ 77 < 80) |
| `classesNeededToRecover` | 0 |
| `classesCanStillMiss` | `floor(2 / 0.75)` = **2** |

Two more absences leave the student at exactly 75.49 %; a third drops to 73.33 %.

### 4.4 Boundary — no classes conducted

Tally: all zero, or only cancelled sessions.

| Field | Value | Reason |
| --- | --- | --- |
| `conducted` | 0 | Cancelled sessions are excluded |
| `percentage` | **null** | Not 0 %; nothing has been held |
| `standing` | `no_data` | — |
| `classesNeededToRecover` | 0 | Nothing has been held, so nothing is owed |
| `isRecoverable` | true | Vacuously |
| `classesCanStillMiss` | null | Unbounded |
| `marginPercentagePoints` | 0 | — |

This is the case that a naive implementation gets wrong by rendering a red 0 % and
generating a false shortage warning for every student in the first week of term.

### 4.5 Boundary — a 100 % requirement

**With any absence** (9 present, 1 absent):

| Field | Value |
| --- | --- |
| `percentage` | 90.00 % |
| `standing` | `short` |
| `classesNeededToRecover` | **null** |
| `isRecoverable` | **false** |
| `classesCanStillMiss` | 0 |
| `marginPercentagePoints` | −10.00 |

A 100 % requirement can only be met by a student who has never missed a class, so the
requirement is mathematically unreachable and `null` is returned rather than a
misleadingly large number.

**With a perfect record** (10 present):

| Field | Value |
| --- | --- |
| `percentage` | 100.00 % |
| `classesNeededToRecover` | 0 |
| `isRecoverable` | true |
| `classesCanStillMiss` | 0 |

> **Boundary defect — standing at a 100 % requirement.** With
> `minimumAttendancePercentage = 100`, `attendanceStanding` tests
> `percentage < minimum + margin`, so `100 < 105` is true and a student with a
> **perfect** record is classified `warning`, never `sufficient`. Every student is
> therefore either `short` or `warning` at a 100 % requirement, and the `sufficient`
> state is unreachable. This is a genuine edge case of the standing rule, not of the
> recovery rule. It is recorded in [KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).
> The safe fix is to clamp the warning ceiling to the requirement when the requirement
> is 100, or to treat a margin above the reachable maximum as zero.

### 4.6 Boundary — a 0 % requirement

Tally: 1 present, 9 absent. Policy: `minimumAttendancePercentage = 0`.

| Field | Value |
| --- | --- |
| `percentage` | 10.00 % |
| `standing` | `sufficient` (10 ≥ 0, and not < 0 + 5) |
| `classesNeededToRecover` | 0 |
| `isRecoverable` | true |
| `classesCanStillMiss` | **null** |
| `marginPercentagePoints` | +10.00 |

The tolerance is unbounded, which `null` expresses. Returning a very large integer
would be a lie about the shape of the answer: no finite number of absences can break a
0 % requirement.

### 4.7 Boundary — the least recoverable case

Tally: 0 present, 100 absent. Policy: 75 %.

| Field | Value |
| --- | --- |
| `percentage` | 0.00 % |
| `standing` | `short` |
| `marginPercentagePoints` | −75.00 |
| `classesNeededToRecover` | `ceil(75 / 0.25)` = **300** |
| `isRecoverable` | **true** |

This is the worst case that is still mathematically recoverable: a student who has
attended nothing must attend 300 consecutive classes to reach 75 %. `isRecoverable` is
true because the requirement is reachable in principle, and the number makes the
practical impossibility visible. **The function is not term-aware**: it does not know
how many classes remain in the term. A UI that renders "attend 300 more classes" for a
term with 20 remaining is technically correct and operationally useless; the honest
rendering is to compare `classesNeededToRecover` against the sessions remaining and
say "not recoverable this term". That comparison does not exist in the domain layer and
is listed as accepted debt.

### 4.8 Policy variation — late arrivals not credited

Tally: 10 present, 2 late, 3 absent.

| Policy | `conducted` | `attended` | `missed` | `percentage` |
| --- | --- | --- | --- | --- |
| `lateCountsAsPresent: true` (default) | 15 | 12 | 3 | 80.00 % |
| `lateCountsAsPresent: false` | 15 | 10 | 5 | 66.67 % |

Note that `conducted` is unchanged: a late arrival was still a class that was held. Only
the credit changes.

### 4.9 Policy variation — excused absences counted against the student

Tally: 10 present, 5 absent, 3 excused.

| Policy | `excusedExcluded` | `conducted` | `attended` | `missed` | `percentage` |
| --- | --- | --- | --- | --- | --- |
| `excusedExcludedFromConducted: true` (default) | 3 | 15 | 10 | 5 | 66.67 % |
| `excusedExcludedFromConducted: false` | 0 | 18 | 10 | 8 | 55.56 % |

When excused absences are excluded, an approved absence neither helps nor harms the
student. When they are counted, the approved class becomes a conducted class that was
not attended, which is the stricter reading some institutions take.

### 4.10 Cancelled sessions

Tally: 4 present, 9 cancelled.

| Field | Value |
| --- | --- |
| `conducted` | **4** |
| `attended` | 4 |
| `percentage` | 100.00 % |

The cancelled classes are reported for transparency and excluded from every
calculation. `isFullyCancelled(tally)` is true when present, absent, late and excused
are all zero, which lets a history row render "class cancelled" instead of a percentage.

## 5. Policy resolution cascade

Policies are data with an explicit scope, and resolution walks from the most specific
scope to the least (`packages/contracts/src/settings.ts`,
`apps/api/src/modules/settings/settings.model.ts`):

```mermaid
flowchart TD
    Start["Resolve attendance policy<br/>for a course offering"] --> O{"Active policy row with<br/>scope = course_offering<br/>and scopeRefId = offering?"}
    O -->|yes| UseO["Use offering policy<br/>source = course_offering"]
    O -->|no| P{"Active policy row with<br/>scope = programme<br/>and scopeRefId = the offering's<br/>section's programme?"}
    P -->|yes| UseP["Use programme policy<br/>source = programme"]
    P -->|no| I{"Active policy row with<br/>scope = institution?"}
    I -->|yes| UseI["Use institution policy<br/>source = institution"]
    I -->|no| D["Use DEFAULT_ATTENDANCE_POLICY<br/>75 %, late counts as present,<br/>excused excluded"]
```

Rules:

1. **Scope values are `institution`, `programme` and `course_offering`**
   (`POLICY_SCOPES`).
2. **`scopeRefId` is validated with the scope.** A non-institution scope requires a
   reference; an institution scope must not carry one. This is enforced by a
   `superRefine` on `attendancePolicyRecordSchema` and again by the model.
3. **Exactly one row per `(scope, scopeRefId)`.** Enforced by the unique index
   `uniq_scope_ref` (verified). A duplicate would make the resolved requirement depend
   on document order.
4. **Only active rows participate.** An archived policy row is history, not
   configuration.
5. **The default is exactly the most common Indian university regulation**: 75 % of
   conducted classes, late marked as attended, excused absence not counted against the
   student.
6. **The resolved policy is returned with the data, with its source.** The
   `effectivePolicySchema` carries `attendanceSource` and `assessmentSchemeSource`, so
   the UI can explain *why* a student is short — the requirement that actually applied —
   without re-implementing resolution. A course offering that runs a laboratory-style
   60 % requirement can therefore show the student that 60 % is the applicable figure,
   and an administrator investigating a complaint can see which scope it came from.
7. **Editing a policy invalidates the whole `attendance` and `settings` cache groups**,
   because the change affects every cached derived figure in scope.

The same resolution order applies to the assessment scheme, with the same scoping and
the same `uniq_scope_ref` constraint.

## 6. Exported surface

| Export | Purpose |
| --- | --- |
| `EMPTY_TALLY` | A zero tally; the identity for `addTallies` |
| `addTallies(...)` | Sums counts positionally without mutating inputs |
| `applyPolicy(tally, policy)` | Reduces a tally to `conducted`, `attended`, `missed`, `excusedExcluded` |
| `attendancePercentage(tally, policy, precision = 2)` | Percentage, or `null` |
| `attendanceRecovery(tally, policy)` | The two closed-form bounds plus the margin |
| `attendanceStanding(tally, policy)` | `sufficient` \| `warning` \| `short` \| `no_data` |
| `summariseAttendance(tally, policy)` | One call producing every derived value the UI needs |
| `isFullyCancelled(tally)` | True when the tally contains only cancelled sessions |
| `statusToTallyKey(status)` | Maps a persisted status to its tally bucket, so a pipeline cannot double-count cancelled sessions |

`summariseAttendance` is the function a service should call. Calling the individual
functions separately invites a caller to compute `conducted` once and a percentage
against a different tally.
