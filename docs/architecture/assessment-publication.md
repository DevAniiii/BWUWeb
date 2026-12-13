# Assessment Publication

**Status: verified** against `packages/domain/src/assessment.ts`,
`packages/domain/src/assessment.test.ts` and
`packages/contracts/src/assessments.ts`. The endpoints and the audit/notification side
effects are **design intent**; the rules and arithmetic are not.

## 1. Two independent axes

The single most important idea in this module is that **publication state and a
student's outcome are different things**:

- The **definition** has a lifecycle: `draft → published → archived`.
- Each **result** has an outcome: `graded | absent | not_submitted | not_graded`.

An assessment can be published while an individual student is marked absent, and a
result can exist (as `not_graded`) long before anything is published. Collapsing the two
into one status field would make it impossible to say "this assessment is final, and
this one student did not sit it".

## 2. Definition lifecycle

```mermaid
stateDiagram-v2
    [*] --> draft: created with maxMarks, sequence, optional date
    draft --> draft: edit title, maxMarks, weightage, date, instructions
    draft --> draft: enter or amend marks (nothing visible to students)
    draft --> published: publish<br/>acknowledgeIncomplete confirmed if any row is not_graded
    published --> published: correct an individual mark<br/>(administrator only, revision recorded)
    published --> draft: unpublish<br/>administrator only, mandatory reason
    published --> archived: archive
    draft --> archived: archive without ever publishing
    archived --> [*]

    note right of published
        maxMarks cannot be edited while published.
        Withdraw first, then edit, then republish.
    end note

    note right of draft
        No student-visible endpoint returns
        a draft definition or its results.
    end note
```

| Transition | Who | Required input | Notes |
| --- | --- | --- | --- |
| create → `draft` | `assessment:define` | `courseOfferingId`, `type`, `title`, `sequence`, `maxMarks` | `weightagePercent` defaults to the matching scheme component |
| `draft` → `draft` (edit) | `assessment:define` | any of title, `maxMarks`, `weightagePercent`, `assessmentDate`, `instructions` | `updateAssessmentRequestSchema` rejects an empty change set |
| `draft` → `published` | `assessment:result:publish` | `acknowledgeIncomplete` (default false), optional `note` | See the checklist in section 4 |
| `published` → `published` (correct a mark) | `assessment:result:correct` — **administrator only** | `status`, `marks`, `reason`, optional `expectedVersion` | Writes an `assessment_result_revisions` row in addition to the audit entry |
| `published` → `draft` (withdraw) | `assessment:result:unpublish` — **administrator only** | `reason` (3–500) | Retracts something students have already seen, which is why faculty cannot do it |
| any → `archived` | `assessment:archive` | — | Excluded from active views; results and revisions are retained |

**Editing a published definition is restricted on purpose.** Changing `maxMarks` of a
published assessment would retroactively reinterpret every mark already shown to
students: a student who saw 17/20 would suddenly be looking at 17/40. The update
contract exists but the service refuses the operation while the definition is
published, and the withdrawal route is the sanctioned path.

## 3. Per-student result lifecycle

```mermaid
stateDiagram-v2
    [*] --> not_recorded
    not_recorded --> not_graded: grid opened, roster row exists, nothing entered
    not_recorded --> graded: mark entered directly
    not_recorded --> absent: decided — did not sit it
    not_recorded --> not_submitted: decided — did not hand it in

    not_graded --> graded: mark entered
    not_graded --> absent: decided — did not sit it
    not_graded --> not_submitted: decided — did not hand it in

    graded --> graded: corrected (mark changed)<br/>revisionCount += 1
    graded --> absent: corrected to a decided absence
    absent --> graded: corrected to a mark
    not_submitted --> graded: corrected to a mark
    absent --> not_submitted: corrected
    not_submitted --> absent: corrected

    note right of not_graded
        Genuinely unknown. Never scored as zero.
        Excluded from the denominator.
        Marks the component incomplete.
    end note

    note right of absent
        A decided outcome. Scored per the
        component's missingTreatment.
    end note
```

Visibility is **orthogonal** to these states and is not shown as a state above, because
it is a property of the definition plus the result's `publishedAt`: a `graded` result
whose definition is still `draft` is invisible to the student, and an `absent` result
whose definition is published is visible.

`marks` is present **if and only if** `status === "graded"`. This is enforced three
times over:

1. `markEntrySchema.superRefine` — the request boundary.
2. `assessmentResultDtoSchema.superRefine` — the response boundary, which also rejects
   `marks > outOf`.
3. `validateMark(marks, maxMarks, status)` in `packages/domain/src/assessment.ts` —
   called from the request validator **and** from the persistence layer, because a
   single mark above the maximum would silently inflate a total.

`validateMark` returns:

| Condition | Message |
| --- | --- |
| `graded` with no mark | "Enter a mark, or record why there is none" |
| `graded` with a negative mark | "A mark cannot be negative" |
| `graded` with `marks > maxMarks` | "The maximum for this assessment is N" |
| non-`graded` carrying a mark | "Only a graded result can carry a mark" |

## 4. Publication checklist

Publication is an explicit, confirmed, audited action — not a side effect of saving.

Before publishing, the service verifies:

- [ ] The caller holds `assessment:result:publish` **and** is assigned to the offering.
- [ ] The definition exists and is in `draft`.
- [ ] The definition's `maxMarks` is positive and every stored `marks` value is within
      it. A row above the maximum blocks publication rather than being clamped.
- [ ] Every row's `marks` is present if and only if its status is `graded`.
- [ ] Every enrolled, active student either has a result row or is recorded as
      `not_graded`. A student with no row at all is not silently treated as absent.
- [ ] Every result with status `graded` has a `maxMarks` snapshot.
- [ ] If any row is `not_graded`, the caller has explicitly set
      `acknowledgeIncomplete: true`. This is the guard against publishing a
      half-entered grid by accident.

The publish operation, in one transaction:

1. Sets the definition's `state` to `published`, with `publishedAt` and `publishedBy`.
2. Sets `publishedAt` on every result row of that assessment.
3. Writes the audit entry `assessment.published` with the counts and the optional note.
4. Invalidates the `assessments` group and the affected `student:<id>` domains, plus
   each student's dashboard domain.
5. Returns `publishAssessmentResponseSchema`: the definition, `publishedResults`,
   `notifiedStudents` and `incompleteRows`.
6. Queues an `assessment_published` notification per student when notification delivery
   is enabled. Notifications are durable MongoDB rows, not ephemeral cache entries.

> `notifiedStudents` is described in the contract as "students notified, when
> notification delivery is enabled". Notification delivery is design intent; the
> response field exists either way.

## 5. What a student can see

| Definition state | Result status | Student sees | Internal-total contribution |
| --- | --- | --- | --- |
| `draft` | any | **Nothing.** The endpoint hard-filters, and no unpublished result is ever written under a student-visible cache key. | none |
| `published` | `graded` | The mark, `outOf`, the percentage and `publishedAt` | counted at `marks ÷ maxMarks × weightagePercent` |
| `published` | `absent` | The status "Absent"; no mark | scored per `missingTreatment` |
| `published` | `not_submitted` | The status "Not submitted"; no mark | scored per `missingTreatment` |
| `published` | `not_graded` | The status "Not graded" | **excluded from the denominator**; component marked incomplete; total labelled provisional |
| `archived` | any | **Nothing** in active views; the values remain in the institution's records and in the audit trail | none |

Additional rules:

1. **The filter is applied to the query, not to the response.** A service that fetched
   everything and filtered afterwards would be one refactor away from leaking.
2. **Publication is re-checked at read time, even on a cache hit.** The cache read
   supplies a `revalidate` callback that re-verifies the underlying publication state
   and forces a reload when it no longer holds. This is why a cache populated before a
   withdrawal cannot serve a withdrawn mark. See
   [caching-strategy.md](caching-strategy.md) and
   [authorization.md](authorization.md) §5.2.
3. **A student cannot see class statistics.** No average, highest, lowest or
   distribution is exposed on a student-facing endpoint, even for a published
   assessment. Those figures exist only on the faculty and administrator views.
4. **A student cannot see another student's result under any parameter.** The
   student-scoped read takes the identity from the session, never from a query
   parameter.
5. **An unpublished assessment is invisible even to a student who knows its id.** The
   by-id route is not exposed to the student role; the student reads through the
   offering view, which filters.

## 6. Correction procedure

### 6.1 Attendance-style direct correction (within the window)

Attendance records can be corrected directly by the assigned faculty member inside
`correctionWindowHours` (default 72). This does **not** apply to published marks.

### 6.2 Correcting a published mark

Faculty cannot. The holder of `assessment:result:correct` — an administrator — performs
the correction:

```
POST /api/v1/assessments/{assessmentId}/results/{studentUserId}/corrections
{
  "status": "graded" | "absent" | "not_submitted" | "not_graded",
  "marks": 18 | null,
  "reason": "Transcription error on the mark sheet; original script re-checked",
  "expectedVersion": 3
}
```

What happens:

1. `validateMark` is applied to the new value.
2. `expectedVersion` is compared with the stored `version`; a mismatch returns
   `CONFLICT` rather than silently overwriting a concurrent change.
3. **An immutable `assessment_result_revisions` row is written** with
   `previousStatus`, `previousMarks`, `newStatus`, `newMarks`, `reason`, `changedBy`,
   `changedAt` and `wasPublished`. Revisions are written **in addition to** the audit
   log, not instead of it: correction history must survive independently of a log that
   has its own retention.
4. The live row is updated, `revisionCount` is incremented and `lastCorrectionReason` is
   set.
5. The audit entry `assessment.result_corrected` is appended with a field-level diff.
6. The affected student's caches are invalidated by domain, and an
   `assessment_corrected` notification is queued.

**What is not possible:** a correction cannot be applied silently. There is no code
path that updates `assessment_results` after publication without writing a revision and
an audit entry, because the reason is a required field of the request contract.

## 7. Withdrawal procedure

Withdrawal returns a published assessment to `draft` so it can be edited and
republished.

1. **Administrator only.** `assessment:result:unpublish` is granted to the
   administrator bundle and withheld from faculty.
2. **A reason is mandatory.** `unpublishAssessmentRequestSchema` requires a 3–500
   character `reason`.
3. **Audited** as `assessment.unpublished` with the reason.
4. **Cache invalidation is immediate.** The `assessments` group version and each
   affected student domain are bumped. Because publication is additionally re-checked on
   every cache read, a value that survives the bump is still discarded at read time.
5. **Students who already saw the mark have seen it.** Withdrawal removes it from the
   active view; it does not un-tell anyone. This is precisely why withdrawal is
   administrator-only and audited, and why the institution should prefer a correction
   over a withdrawal when the mark was merely wrong rather than mispublished.
6. **Existing result rows are retained.** Withdrawal changes the definition's state;
   it does not delete marks. A subsequent republish restores visibility with the
   current values.

## 8. Internal-total aggregation

### 8.1 Inputs

Aggregation is driven entirely by an `AssessmentScheme` stored against the offering or
resolved from a wider scope. The default scheme:

| Component key | Type | Label | Weightage | Default max | `requiredCount` | `bestOfCount` | `missingTreatment` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ct1` | `ct1` | Class Test 1 | 15 % | 20 | 1 | null | `zero` |
| `ct2` | `ct2` | Class Test 2 | 15 % | 20 | 1 | null | `zero` |
| `assignments` | `assignment` | Assignments | 20 % | 10 | 3 | 2 | `zero` |

Internal total = **50 marks**. Institutions override the scheme per programme or per
offering.

### 8.2 The rule that must not be broken: unknown is not zero

| Status | Meaning | Scored as zero? |
| --- | --- | --- |
| `not_graded` | Not assessed yet — genuinely unknown | **Never.** Excluded from the denominator, and the component is marked incomplete |
| `absent` | The institution decided: did not sit it | Only when the component says `missingTreatment: "zero"` |
| `not_submitted` | The institution decided: did not hand in | Only when the component says `missingTreatment: "zero"` |

Excluding `not_graded` from the denominator means a provisional total can only ever be
an **upper bound**, and any component containing an unknown is reported as incomplete so
the UI labels the figure provisional rather than final. Scoring `not_graded` as zero
would quietly tell a student they had failed work that has not been looked at.

### 8.3 Per-component arithmetic

```
numerator        = Σ marks of the counted results
scoredMaximum    = Σ maxMarks of the counted results
penaltyMaximum   = (missingTreatment === "zero")
                     ? Σ maxMarks of the decided results that must count
                     : 0
denominator      = scoredMaximum + penaltyMaximum
achievedPercent  = denominator > 0 ? (numerator ÷ denominator) × 100 : null
achieved         = achievedPercent === null
                     ? null
                     : (achievedPercent ÷ 100) × weightagePercent
```

Component matching: results are matched by `componentKey` first; a result recorded
before a scheme existed carries no key, so it falls back to matching on `assessment.type`
where only one component of that type exists.

Publication filter: `includeUnpublished` is `true` for faculty views so a draft grid
still shows a running total, and `false` for student views. The API additionally
re-checks publication downstream, because a cache populated before a withdrawal must not
leak a mark.

**`bestOfCount` is applied on the ratio, not the raw mark**, so a component whose
assessments have different maximum marks still drops the genuinely weakest performances.

**The drop allowance is consumed by decided absences before pending work.** That
ordering is deliberate: under a "best two of three" rule a student may legitimately skip
an assignment, so an absence should be the one discarded. A pending assessment is only
discarded once no absence remains to absorb the allowance, and while it remains in the
selection the component stays incomplete.

```
if bestOfCount === null:
    counted          = all graded
    mustCountDecided = all decided
    mustCountPending = all pending
else:
    counted           = top bestOfCount graded by ratio
    allowance         = candidates − bestOfCount
    droppedDecided    = min(allowance, decided.length)
    allowance        -= droppedDecided
    droppedPending    = min(allowance, pending.length)
    mustCountDecided  = decided[droppedDecided …]
    mustCountPending  = pending[droppedPending …]
```

**Completeness:**

```
enoughAssessments = candidates.length ≥ requiredCount
isComplete = enoughAssessments
          && mustCountPending.length === 0
          && (missingTreatment === "zero" || mustCountDecided.length === 0)
```

Under `missingTreatment: "exclude"`, a decided absence is removed from the denominator
but permanently prevents the component from being final — the student was absent from
something worth marks, and the institution has chosen not to penalise them for it, which
is different from the component being complete.

### 8.4 Total

```
maximum          = Σ component.maximum   (= Σ weightagePercent)
rawAchieved      = Σ (component.achieved ?? 0)
achieved         = results.length > 0
                     ? round(rawAchieved, rounding, roundingPrecision)
                     : null
percentage       = (maximum > 0 && achieved !== null) ? (achieved ÷ maximum) × 100 : null
isComplete       = every component isComplete
                && (!requireAllComponentsPublished
                    || componentsPublished === components.length)
```

With nothing recorded there is no total to show. Reporting `0 / 50` would read as "you
scored nothing", when the truth is "nothing has been assessed yet".

### 8.5 Worked example — the default scheme

Marks: CT-1 16/20, CT-2 12/20, assignments 8/10, 6/10 and 10/10. Everything published.

**CT-1** (`bestOfCount` null):

| Quantity | Value |
| --- | --- |
| counted | the single graded result |
| numerator | 16 |
| scoredMaximum | 20 |
| penaltyMaximum | 0 (no decided absences) |
| denominator | 20 |
| `achievedPercent` | 80.00 % |
| `achieved` | 0.80 × 15 = **12.00** |
| `isComplete` | true |

**CT-2**:

| Quantity | Value |
| --- | --- |
| achievedPercent | 12 ÷ 20 = 60.00 % |
| achieved | 0.60 × 15 = **9.00** |
| isComplete | true |

**Assignments** (`bestOfCount: 2`, `requiredCount: 3`):

| Quantity | Value |
| --- | --- |
| candidates | 3 (all graded) |
| counted | the two highest by ratio: 10/10 (100 %) and 8/10 (80 %) |
| numerator | 18 |
| scoredMaximum | 20 |
| achievedPercent | 90.00 % |
| achieved | 0.90 × 20 = **18.00** |
| isComplete | true (3 candidates ≥ 3 required, no pending) |

**Total**:

| Quantity | Value |
| --- | --- |
| maximum | 15 + 15 + 20 = **50** |
| rawAchieved | 12.00 + 9.00 + 18.00 = 39.00 |
| achieved | **39.00** |
| percentage | 78.00 % |
| isComplete | true |

Asserted in `assessment.test.ts` as
`[80, 60, 90] → achieved 39, maximum 50, percentage 78, isComplete true`.

### 8.6 Worked example — a missing mark is not a zero

Same scheme, marks: CT-1 20/20, CT-2 `not_graded`, assignments `not_graded`.

| Component | achievedPercent | pendingCount | isComplete | Note |
| --- | --- | --- | --- | --- |
| CT-1 | 100.00 % | 0 | true | 1.00 × 15 = 15.00 |
| CT-2 | **null** | 1 | **false** | "1 not yet graded — total is provisional" |
| Assignments | **null** | 1 | **false** | 1 of 3 recorded |

Total: `achieved` = 15.00 of 50 → 30.00 %, `isComplete` false, with the note
"Provisional: Class Test 2, Assignments not fully recorded".

The CT-2 figure is `null`, **not** `0 %`. Had `not_graded` been scored as zero, the total
would have read 15/50 = 30 % with CT-2 contributing nothing — the same number, but
presented as final rather than provisional, and the student would have been told they had
failed an examination nobody had marked.

### 8.7 Worked example — a decided absence under the default treatment

Marks: CT-1 `absent`, CT-2 20/20, assignments 10/10, 10/10, 10/10.

| Component | numerator | scoredMaximum | penaltyMaximum | denominator | achievedPercent | isComplete |
| --- | --- | --- | --- | --- | --- | --- |
| CT-1 | 0 | 0 | 20 | 20 | 0.00 % | **true** |
| CT-2 | 20 | 20 | 0 | 20 | 100.00 % | true |
| Assignments | 20 | 20 | 0 | 20 | 100.00 % | true |

Total: 0.00 + 15.00 + 20.00 = **35.00 of 50 (70.00 %)**, `isComplete` **true**, with the
note "1 counted as zero (absent or not submitted)".

An absent student's component is **complete**: the institution has decided, and there is
no outstanding work. This is the distinction from `not_graded`.

### 8.8 Worked example — best-of interaction with missing work

Three assignments under `bestOfCount: 2`, `missingTreatment: "zero"`.

| Input | counted | mustCountDecided | mustCountPending | achievedPercent | isComplete | Why |
| --- | --- | --- | --- | --- | --- | --- |
| 8/10, 6/10, absent | 8, 6 | none (absence absorbed the drop allowance) | none | 70.00 % | **true** | The absence is the discarded assessment, which is the point of best-of |
| 10/10, 10/10, 10/10 | 10, 10 | none | none | 100.00 % | true | — |
| 8/10, 6/10, `not_graded` | 8, 6 | none | none (pending absorbed the allowance) | 70.00 % | **true** | Once two marks exist, best-of is final: the third could not change the result |
| 10/10, absent, `not_graded` | 10 | none (the absence absorbed the allowance) | 1 (the pending one must count) | 100.00 % | **false** | The absence consumed the drop, leaving the ungraded one outstanding |

The third and fourth rows are the cases a naive implementation gets wrong. The rule is
not "incomplete if anything is pending"; it is "incomplete only if a pending assessment
would actually be counted".

### 8.9 Worked example — different maximum marks

Assignments of 5/10, 80/100 and 18/20, `bestOfCount: 2`.

Ratios: 50 %, 80 %, 90 %. Best two are 90 % and 80 %. `numerator` = 18 + 80 = 98,
`scoredMaximum` = 20 + 100 = 120, `achievedPercent` = 81.67 %. Dropping by ratio rather
than by raw mark is what prevents the assessment with the largest maximum from always
surviving.

### 8.10 Worked example — rounding modes

One component, weightage 100 %, `defaultMaxMarks: 3`, mark 2/3 = 66.666… %.

| `rounding` | `roundingPrecision` | `achieved` |
| --- | --- | --- |
| `half_up` (default) | 2 | 66.67 |
| `floor` | 2 | **66.66** |
| `none` | any | 66.666666… |

`floor` is implemented as `Math.floor(scaled + 1e-9)` and `half_up` as
`Math.round(scaled + 1e-9)`. The epsilon absorbs binary representation error so a value
that is mathematically exact is not pushed down by a fraction too small to represent.

Institutions that must not round a student's internal marks upward — a common
examination-regulation requirement — set `rounding: "floor"`. The rounding mode and
precision are part of the scheme, and the scheme is part of the total, so two offerings
can round differently in the same term without ambiguity.

## 9. Report side

`courseAssessmentReportSchema` exposes, for one offering:

- Per assessment: `graded`, `absent`, `notSubmitted`, `notGraded`,
  `completionPercentage`, `average`, `highest`, `lowest`.
- `missingMarks`: students with at least one outstanding (`not_graded`) mark, so a
  faculty member can see what is holding up publication.
- `internalTotals`: every student's achieved, maximum, percentage and `isComplete`.

`completionPercentage` is `graded ÷ (graded + notGraded)`. Absent and not-submitted rows
are **complete outcomes, not outstanding work**, and are excluded from the denominator —
a class where half the students were absent is fully marked, not half marked.
`average`, `highest` and `lowest` are computed over graded marks only and are `null` when
nothing has been graded.
