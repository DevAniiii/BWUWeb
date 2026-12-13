# 0008 — Absence is not zero

## Status

Accepted

## Date

2026-12-13

## Context

An internal-assessment component is fed by several assessments, and at any point some of
them have no mark. Three genuinely different situations produce that:

1. **The assessment has not been marked yet.** The script is with the examiner, the
   submission deadline has not passed, or the faculty member has simply not entered the
   marks. The institution does not yet know the outcome.
2. **The student did not sit it.** The institution has *decided*: the student was absent.
3. **The student did not hand it in.** The institution has *decided*: no submission.

The arithmetic has to distinguish these. If (1) is treated as zero, then a student whose
CT-2 has not been marked is told they scored nothing on it, their internal total drops by
that component's weightage, and any shortage warning computed from it is wrong. In a
"best two of three assignments" scheme, treating an unmarked assignment as zero would also
distort the drop: the unmarked one looks like the weakest performance and would be
dropped, hiding the fact that the component is not yet decidable.

The rule is implemented in `packages/domain/src/assessment.ts`, tested in
`assessment.test.ts`, and enforced at the request and response boundaries by
`markEntrySchema` and `assessmentResultDtoSchema`.

## Decision

Model four result statuses, and never conflate them:

| Status | Meaning | Scored as zero? | Counts in the denominator? |
| --- | --- | --- | --- |
| `graded` | Assessed, with a mark | n/a — the mark is the score | yes |
| `absent` | Decided: did not sit it | only if the component's `missingTreatment` is `zero` | yes if `zero`, no if `exclude` |
| `not_submitted` | Decided: did not hand it in | only if the component's `missingTreatment` is `zero` | yes if `zero`, no if `exclude` |
| `not_graded` | **Genuinely unknown** | **Never** | **Never** — excluded unconditionally |

Consequences of the rule, enforced in the aggregation:

1. **`marks` is present if and only if `status === "graded"`.** A non-`graded` result
   cannot carry a mark, and a `graded` result cannot be without one. Enforced by
   `validateMark`, by `markEntrySchema.superRefine` and by
   `assessmentResultDtoSchema.superRefine`.
2. **A component containing a `not_graded` result that must count is incomplete.**
   `isComplete` requires `mustCountPending.length === 0`, so a total that includes an
   unknown is never presented as final.
3. **A provisional total is an upper bound.** Because `not_graded` is excluded from the
   denominator, every unknown can only add marks, never remove them.
4. **A component with nothing recorded has `achievedPercent: null`, not `0`.**
5. **The total is `null` when nothing has been recorded at all.** Reporting `0 / 50` would
   read as "you scored nothing" when the truth is "nothing has been assessed yet".
6. **`absent` and `not_submitted` may be excluded instead of scored.** Under
   `missingTreatment: "exclude"` they leave the denominator but the component becomes
   permanently incomplete, because the institution has chosen not to penalise a decided
   absence — which is different from the component being decidable.
7. **The UI labels the figure provisional** using the component notes, so the student is
   told the total may change rather than being shown a final-looking number.

## Consequences

### Positive

- **A student is never told they failed work that has not been looked at.** This is the
  primary benefit and the reason the rule is non-negotiable.
- **Provisional totals are honest.** They are labelled, and because they are upper bounds
  a student can rely on them for planning: the final total cannot be higher.
- **Publication is a meaningful act.** Because `not_graded` blocks completeness, the
  publication checklist can require `acknowledgeIncomplete`, which is what stops a
  half-entered grid from being published by accident.
- **`absent` remains a decision, not an absence of a decision.** An institution can
  correctly record that a student did not sit an examination without pretending the
  result is unknown.
- **The three cases are visible in the marks grid.** A faculty member sees
  `not_graded` (outstanding), `absent` (decided) and `graded` (done) as distinct states,
  which is also what makes `completionPercentage = graded ÷ (graded + notGraded)` the
  right measure of how far the class has got.
- **"Best of N" behaves correctly.** An unmarked assignment is not treated as the weakest
  performance and silently dropped.

### Negative

- **The arithmetic is more complex than `sum(marks) / sum(max)`.** There is a pending
  term, a decided-absence term, a per-component treatment and a selection step. That
  complexity is the price of correctness and it is confined to one pure module.
- **Every status has to be handled everywhere.** A report, a grid, a serialiser and a
  badge map all need four cases rather than two. The enumerations and their labels live in
  one place (`packages/contracts/src/common/enums.ts`), which keeps the UI from drifting
  but does not remove the work.
- **A total can be provisional for a long time.** If a faculty member never marks the last
  assignment, the component stays incomplete and the student sees a provisional figure
  indefinitely. This is *correct* but operationally unsatisfying; the remedy is the
  `missingMarks` report on the course assessment report, which names the students holding
  up publication, plus the faculty dashboard's draft-assessment list.
- **A client that ignores `isComplete` will show a provisional number as final.** The
  contract carries the flag and the notes; a careless client can still render it wrong.
- **`missingTreatment` is another configuration an institution can get wrong.** A
  component configured as `zero` will score decided absences at zero, which is a
  deliberate institutional choice but looks harsh if set by accident.
- **Storage carries a status per result rather than a nullable mark.** Four states instead
  of two, and the constraint that a non-`graded` result stores `marks: null` must be
  maintained by every writer.

## Alternatives considered and why rejected

### A nullable `marks` field with `null` meaning "not marked"

Rejected. `null` cannot distinguish "not marked yet" from "decidedly absent". A student
who did not sit an examination and a student whose paper has not been marked would be
indistinguishable, and the aggregation would have to guess. Guessing the difference
between an unknown and a zero is exactly the bug this decision exists to prevent.

### Scoring `not_graded` as zero and flagging the row as provisional

Rejected, and this is the alternative a reasonable engineer proposes first because it
makes the arithmetic simple: `sum(marks ?? 0) / sum(maxMarks)`. It fails on three counts.
It *reports a number that is wrong* — the component contributes zero to the numerator
while contributing its full maximum to the denominator, so the total is understated rather
than merely incomplete. It *distorts best-of selection* — an unmarked assessment scores
0 % and is dropped as the weakest, so a student who has done two of three assignments well
could appear to have completed the component. And it *makes the provisional flag the only
signal*, so any client that misses the flag shows an understated final mark.

### A single `marks` field with `0` meaning absent

Rejected outright. It is indistinguishable from an awarded zero, which is one of the
outcomes the product must be able to record.

### Treating all missing work as `exclude`

Rejected. It is a valid institutional choice for a component — that is why
`missingTreatment: "exclude"` exists — but it cannot be the only behaviour. A student who
did not sit an examination is not the same as a student whose examination has not been
marked, and an institution that wants decided absences to count as zero must be able to
configure that.

### Computing the total only when every component is complete

Rejected. A student mid-term would see nothing at all rather than a provisional figure,
and a faculty member entering marks would have no running total to check their work
against. The contract already supports the stricter variant through
`requireAllComponentsPublished`, which a scheme can opt into.

### Storing the internal total on the student's record

Rejected for the same reason as in [0002](0002-mongodb-as-system-of-record.md): a stored
derived value can be wrong with no way to tell. A scheme edit, a late correction or a
publication change would each invalidate it, and any missed recomputation would silently
show a figure computed under a rule that no longer applies. Recomputing from results means
a scheme change is a version bump.
