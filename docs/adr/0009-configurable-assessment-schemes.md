# 0009 — Internal-assessment arithmetic is driven by a configurable scheme

## Status

Accepted

## Date

2026-12-13

## Context

No two universities compute internal marks the same way. Among the variations that are
common, and that a single institution may use simultaneously across programmes:

- Different weightings: CT-1 15 % / CT-2 15 % / assignments 20 % is common; 20/20/10 is
  also common; some institutions use four components.
- Different assessment counts: one class test, or two, or three.
- "Best N of M" rules: best two of three assignments, best three of five quizzes,
  drop the worst class test.
- Different maximum marks per assessment, sometimes within one component.
- Different treatment of a missed assessment: score it zero, or exclude it.
- Different rounding: some examination regulations prohibit rounding a student's internal
  mark upward.
- Different publication requirements: some institutions will not show a total until every
  component is published.

Hard-coding any of these makes the product wrong for the second institution, and the
internal total is a high-stakes number: it feeds examination eligibility and, in some
regulations, the final grade. A hard-coded implementation would also have to be
re-verified against the domain rules on every change, whereas a data-driven one is
verified once and then configured.

## Decision

Internal-assessment arithmetic is **data-driven by an `AssessmentScheme`** attached to a
course offering, resolved through an explicit scope cascade.

| Element | Decision |
| --- | --- |
| Unit of configuration | A named `AssessmentScheme` with 1–12 weighted components |
| Scope | `institution`, `programme` or `course_offering`, with the same resolution cascade as attendance policy: offering → programme → institution |
| Uniqueness | Exactly one scheme per `(scope, scopeRefId)`, enforced by a unique index |
| Override | A `course_offerings` row may carry an `assessmentSchemeOverride` for a single run |
| Component fields | `key`, `type`, `label`, `weightagePercent`, `defaultMaxMarks`, `requiredCount`, `bestOfCount`, `missingTreatment`, `requireComplete` |
| Scheme-level fields | `components[]`, `rounding` (`none` \| `half_up` \| `floor`), `roundingPrecision` (0–2), `requireAllComponentsPublished` |
| Default | CT-1 15 %, CT-2 15 %, best 2 of 3 assignments 20 % → internal total out of 50 |
| Implementation | One pure module, `packages/domain/src/assessment.ts`, used by the API, the worker and the client |
| Selection rule | `bestOfCount` applies to the **ratio**, not the raw mark |
| Drop allowance order | Consumed by decided absences before pending work |
| Marks above the maximum | Rejected in the domain layer **and** by schema validation |

Validation that keeps a scheme coherent:

- Component keys are unique within a scheme and match `^[a-z0-9_]+$`.
- Weightages sum to at most 100 %.
- `bestOfCount ≤ requiredCount`.
- `defaultMaxMarks` is positive and at most 1000.
- A scheme has at least one component.

## Consequences

### Positive

- **One deployed binary serves institutions with different regulations.** The variations
  listed in the context become configuration rather than code.
- **A per-offering override is possible without duplication.** A laboratory section can
  weight differently from its lecture sections, which is exactly what the override field
  is for.
- **The arithmetic is verified once and cannot diverge.** The API, the worker and the
  client call the same pure functions, so a student-facing total and a report total
  cannot differ.
- **A scheme is inspectable and auditable.** An administrator can read the configuration
  and explain a total to a student, and `effectivePolicySchema` reports which scope the
  scheme was resolved from.
- **A scheme change is a version bump, not a migration**, because no total is stored.
- **The default is a real default.** CT-1 15 / CT-2 15 / best two of three assignments 20
  out of 50 is the most common structure, so a first deployment is correct without
  configuration.
- **Rounding is explicit.** An institution that must not round upward sets `floor`, and
  the setting is part of the total rather than a display concern.

### Negative

- **A misconfigured scheme produces wrong totals silently.** A weightage of 150 % is
  rejected, but a weightage of 15 % where 20 % was intended is accepted and produces a
  plausible, wrong number. There is no way for the system to know the intended value.
  Mitigations: the scheme is visible on the administrator screen, the effective policy is
  returned with the data, and a change is audited.
- **Configuration surface is large.** Nine fields per component, and a scheme can have
  twelve components. An administrator can make a scheme that is valid but pedagogically
  odd.
- **More code than a fixed formula.** Matching results to components (including the
  fallback for results recorded before a scheme existed), the selection step, the
  pending/decided terms and the completeness rule are all work that a hard-coded
  `sum(marks) / sum(max)` would not need.
- **The scheme must be resolved on every aggregation.** Resolution is cached under the
  `settings` and `assessments` groups, but it is still a lookup on a cache miss, and
  editing a scheme invalidates a whole group.
- **`bestOfCount` combined with `missingTreatment` is subtle.** The drop allowance is
  consumed by decided absences before pending work, and the interaction determines
  completeness. It is documented and tested, but it is the part of the module most likely
  to be misread.
- **A scheme edit does not retroactively apply to a published total** in the sense that
  students may already have seen the old figure. Publication is an explicit workflow
  precisely so that a change is a decision rather than an accident.

## Alternatives considered and why rejected

### A fixed formula: CT-1 15 % + CT-2 15 % + best 2 of 3 assignments 20 %

Rejected. It is correct for one institution and wrong for the next, and the internal total
is not a number a product can be approximately right about. It would also make the
offering-level override impossible, so a laboratory section could never be configured
differently.

### Code-level strategy pattern selected by a string on the offering

Rejected. A named strategy still requires a deployment for a new regulation, so it buys
only the ability to switch between a fixed set of pre-written behaviours. The variations
are not a small closed set: weightings, counts, best-of rules, per-component missing
treatment and rounding combine multiplicatively.

### Storing the internal total as a computed field on the enrolment

Rejected. A stored derived value can be wrong with no way to tell, and a scheme change
would require recomputing every affected record. See
[0002](0002-mongodb-as-system-of-record.md). The performance argument for storing it is
weak: the aggregation runs over an offering's results, which is a bounded set served by
`{ courseOfferingId: 1, studentUserId: 1 }`.

### Applying `bestOfCount` to the raw mark rather than the ratio

Rejected, and this is a subtle one worth recording. If assignments are marked out of 10,
10 and 100, then raw-mark ordering would always keep the 100-mark assessment regardless of
performance, and a student who scored 45/100 would beat one who scored 9/10. Ordering by
the ratio is the only interpretation that drops the genuinely weakest performances.

### Allowing weightages to exceed 100 % and normalising

Rejected. Normalising hides a configuration error: a scheme claiming 120 % of components
would silently scale everything down by 1.2, and the administrator who made the mistake
would not learn about it. Rejecting the scheme at validation time is the honest behaviour.

### Per-student component overrides

Rejected. It would make the total depend on a per-student exception that no report could
summarise, and there is no academic case for it: the regulation applies to a component,
not to a student. A student-specific adjustment is a correction to a mark, which is a
different workflow with its own audit trail.

### Making the scheme global (institution-wide only)

Rejected. Programmes genuinely differ, and the scope cascade already exists for attendance
policy. Reusing the same `policyScope` enumeration and the same resolution order keeps one
explanation for "why is this number what it is", rather than two.
