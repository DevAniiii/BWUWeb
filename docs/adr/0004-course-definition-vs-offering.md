# 0004 — Course definition and course offering are separate entities

## Status

Accepted

## Date

2026-12-13

## Context

A university teaches a subject many times, to many groups, in many terms, often with
different instructors. "CSE201 Data Structures" is one subject with one code, one title
and one credit value, and it appears on every student's record identically. In a single
term it may run for four sections, each with its own instructor, its own roster and its
own marks.

The product must record attendance and internal marks. Both are per-teaching-event facts:
a class was held on a date for a specific group, and a student scored a mark in a
specific assessment. Neither makes sense against an abstract subject.

The pressure toward a single "course" entity is real: administrators talk about "the
course", the timetable lists a course code, and a naive schema with one collection is
simpler.

## Decision

Model **two** entities, and make every academic record reference the second one:

| Entity | Collection | Represents | Has instructors? | Has a roster? | Has a register or marks? |
| --- | --- | --- | --- | --- | --- |
| **Course definition** | `courses` | A reusable subject: `CSE201 Data Structures`, 4 credits, owned by a department | no | no | no |
| **Course offering** | `course_offerings` | That subject taught to one section in one term: course × term × section × mode | yes, via `faculty_assignments` | yes, via `enrolments` | yes |

Attendance sessions, assessment definitions and assessment results all reference the
**offering**:

```
courses ──< course_offerings ──< faculty_assignments
                            ├──< enrolments
                            ├──< attendance_sessions ──< attendance_records
                            └──< assessment_definitions ──< assessment_results
```

The unique key that makes the split work is
`{ termId, sectionId, courseId, mode }` on `course_offerings`: the same subject may run
once per mode for a section in a term, but not twice. Enrolment uniqueness is
`{ courseOfferingId, studentUserId }`, not `{ courseId, studentUserId }`, which is what
allows a student to be enrolled in two offerings of the same subject only if the registrar
explicitly permits it across sections.

An offering also carries the two per-run overrides: an `assessmentSchemeOverride` and an
`attendancePolicyOverrideId`. A laboratory section can therefore run a 60 % attendance
requirement while the lecture sections use the institution's 75 %, without duplicating
configuration anywhere else.

## Consequences

### Positive

- **The same subject runs in parallel sections independently.** Four sections, four
  instructors, four rosters, four registers, four sets of marks — and one course code on
  every transcript.
- **Marks and registers have an unambiguous owner.** "Who teaches this?" and "who is
  enrolled?" have exactly one answer, which is what makes the resource-scope check in
  [0011](0011-permission-strings-over-role-checks.md) possible: a faculty member's
  authority is derived from an active assignment to an offering.
- **Per-run policy is a field, not a new course.** A lab section with a different
  attendance requirement does not require a second course definition.
- **History is natural.** A new term creates new offerings; last term's register and
  marks are untouched and remain readable.
- **Reporting aggregates correctly.** A subject-level report groups offerings by
  `courseId`; a section-level report filters by offering. Neither requires a schema
  change.
- **Cancel-and-replace works.** If an instructor leaves mid-term, the assignment is ended
  and a new one created; the offering, its register and its marks are unaffected.
- **The course catalogue is stable.** Editing a course title does not touch any offering,
  so a rename is a catalogue operation.

### Negative

- **Every write on the hot path must resolve the offering first.** Recording attendance
  requires the offering (for the roster) and the permission check requires the assignment.
  In practice this is two indexed lookups, and the roster endpoint returns everything the
  marking screen needs in one request.
- **Two collections to administer.** Creating a term's teaching requires offerings to be
  created and instructors assigned; a single-entity model would let a timetable entry be
  the record. The import path (`faculty_assignments` CSV kind) exists partly for this.
- **Duplication of derived fields.** An offering's `courseTitle` and `credits` are read
  from the course definition but resolved to the offering's own value where an override
  exists. Serialisers must be consistent about which value wins, and the rule is: the
  offering's `credits` if set, otherwise the course definition's.
- **A denormalised `courseOfferingId` on results and records.** It exists so a
  per-offering aggregation is a range scan rather than a join through definitions. The
  cost is that moving a definition between offerings would leave a stale field, so
  `(assessmentId, courseOfferingId)` must be treated as immutable after creation.
- **More rows.** Four sections of one subject produce four offerings, four assignment
  sets, four registers and four times the attendance rows, compared with a model that
  stored attendance against the subject. This is the correct cost: the data genuinely is
  different per section.

## Alternatives considered and why rejected

### A single `courses` collection holding both definition and delivery

Rejected. It forces one of two bad choices: either the course is unique per
section-and-term, in which case `CSE201` exists four times and a student's transcript has
four ambiguous lines; or the course is unique per subject, in which case it can hold only
one instructor and one roster, and parallel sections become impossible without adding
arrays that must be filtered on every read. It also makes the unique constraint on
enrolment meaningless, because `{ courseId, studentUserId }` would prevent a student from
ever taking the same subject twice, even in different terms.

### A `course_instances` table with a self-reference to a template row

Rejected as the same model with a worse name. A self-referencing `courses` collection
makes every query ambiguous about whether it wants definitions or instances, and makes
the unique constraint on `{ termId, sectionId, mode }` — which is what actually prevents a
duplicate offering — impossible to declare cleanly. Two collections with two clear
meanings is simpler to query and simpler to explain.

### Attendance against the section rather than the offering

Rejected. A section takes several subjects, so attendance against a section would have to
carry a subject discriminator anyway, and the register would mix subjects. It also makes
the faculty assignment meaningless: a faculty member teaches a subject to a section, not
a section.

### Attendance against the course definition with a section field on each record

Rejected, and this is the most tempting of the alternatives. It works until the same
subject is taught by two instructors to two sections in one term: the register would be
one collection with a section discriminator, the unique key would have to include the
section, the assessment definitions would have to include the section (so the same CT-1
exists twice), and every query would need the discriminator or risk mixing sections.
Separating the offering makes the discriminator the primary key.

### Storing the offering entirely by embedding it in the course definition

Rejected on the document size limit and on write contention. A course taught for a decade
across sections and terms would accumulate an unbounded array of offerings, and every
mutation to any offering would rewrite the course document, so two instructors marking
attendance in parallel sections would contend on the same document.

### Modelling "enrolled in the subject" rather than "enrolled in the offering"

Rejected. A student is enrolled in a specific teaching group with an instructor and a
register. Enrolling them in the subject would leave the register without a roster: the
system would have to infer which section's class they attended, and a student taking
CSE201 in section A could appear in section B's register.
