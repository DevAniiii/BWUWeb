# Product Scope

**Status: verified** against `packages/contracts/src` — the scope is expressed in what the
contracts model, and the exclusions are visible as absent collections. The legacy portal's
implemented features are verified by reading `legacy/bwuweb-portal/`.

## 1. What the product is

A three-portal academic management system that records **attendance** and **internal
assessment** (CT-1, CT-2 and assignments) and administers the academic structure those
records hang from.

| Portal | Who | Primary questions it answers |
| --- | --- | --- |
| Student | An enrolled student | "Am I eligible? What did I score? What do I need to do?" |
| Faculty | A person teaching one or more offerings | "Who is in my class? Have I submitted the register? What still needs marking? What do I publish?" |
| Administrator | Registrar, department office, examination cell | "What is the state of the institution? Who is enrolled where? Who needs a correction reviewed?" |

The product is deliberately narrow. Narrowness is what allows attendance arithmetic and
assessment aggregation to be correct, configurable and explainable rather than approximate.

## 2. In scope

### 2.1 Academic structure administration

| Capability | Detail |
| --- | --- |
| Departments | Code, name, head of department; archived, never deleted |
| Programmes | Degree programmes with duration and term count |
| Academic years and terms | The session and the teaching periods inside it, with exactly one current term |
| Batches and sections | Cohort and teaching group, with capacity and an advisor |
| Course definitions | The reusable subject catalogue: code, title, credits, type |
| Course offerings | A subject taught to one section in one term, with mode, credits, instructors and roster |
| Faculty assignments | Who teaches which offering, with `primary` and `co_faculty` roles |
| Enrolments | Who is on an offering's roster, with drop and completion history |

All structural records are archived rather than deleted. See
[adr/0010](../adr/0010-archive-not-delete.md).

### 2.2 Attendance

| Capability | Detail |
| --- | --- |
| Open a class session | Date, slot, optional times and topic |
| Record the roster | Present, absent, late, excused per enrolled student |
| Save as draft or submit | A draft is invisible to students; submission makes it authoritative |
| Cancel a class | A session-level property; the class is excluded from every denominator for every student |
| Correct within a window | Direct correction by the assigned faculty member inside `correctionWindowHours` (default 72) |
| Lock after the window | Beyond it, no direct edit; a correction request is required |
| Summary and history | Per subject and overall, with standing and recovery figures |
| Shortage reporting | Students below the requirement, per offering, section, programme or institution |
| Export | Attendance registers and summaries as CSV |

### 2.3 Internal assessment

| Capability | Detail |
| --- | --- |
| Define an assessment | CT-1, CT-2 or assignment, with sequence, maximum marks and date |
| Configurable scheme | Weightages, required counts, best-of rules, missing-mark treatment, rounding, scoped per institution, programme or offering |
| Enter marks | Draft or submit, with optimistic concurrency |
| Four outcome states | `graded`, `absent`, `not_submitted`, `not_graded` — kept distinct, because absence is not zero |
| Publish explicitly | An audited, confirmed action with an incomplete-work acknowledgement |
| Withdraw | Administrator only, with a mandatory reason |
| Correct published marks | Administrator only, recorded in an immutable revision history as well as the audit log |
| Student view | Published marks, per-component breakdown and a provisional-aware internal total |
| Reports | Per-assessment statistics, students with outstanding marks, internal totals |
| Export | Marks and internal totals as CSV |

### 2.4 Cross-cutting

| Capability | Detail |
| --- | --- |
| Authentication | Server-side sessions in Redis with an HTTP-only cookie; password reset; session listing and revocation |
| Authorisation | 40 granular permissions with role defaults, institutional overrides, per-account grants and revocations, plus resource-scope checks |
| Announcements | Two-dimensional targeting: audience (who) × scope (where), with priority, pinning and expiry |
| Notifications | Durable per-user messages for publication, correction, shortage and announcements |
| Corrections | A request/review workflow for locked attendance records and published marks |
| Bulk import | Two-phase CSV import for students, faculty, enrolments and faculty assignments, with row-level errors |
| Background jobs | Durable, leased jobs for imports, exports, bulk notifications, shortage scans and maintenance |
| Reports and exports | Attendance and assessment reporting with CSV export |
| Audit | An append-only log of consequential actions with field-level diffs |
| Settings | Institution profile, timezone, session security, retention, attendance policy and assessment scheme |

## 3. Out of scope

Each exclusion is a decision, not an omission. Each is excluded for one of three reasons:
it is a different bounded problem, it carries financial or regulatory obligations the
product is not built to meet, or it would require data the product deliberately does not
collect.

| Excluded | Why |
| --- | --- |
| **Semester and university examinations** | A different bounded problem with its own lifecycle: examination forms, hall tickets and admit cards, seating plans, invigilation, external paper setting, revaluation, supplementary examinations and SGPA/CGPA computation under a regulation that changes between programmes. The product records **internal** assessment only. Attempting both in one data model would force the internal scheme and the examination regulation into one configuration, and they are governed by different bodies and different calendars. The student portal must therefore be explicit that the CT-1 and CT-2 marks shown are internal marks and not a final result. |
| **Fees** | Financial obligations: payment gateways, receipts, reconciliation, refunds, scholarship and concession logic, defaulter reporting and financial audit. None of that is academic-record management, and handling money brings PCI-DSS scope and statutory financial reporting that this product is not designed for. |
| **Payroll** | As fees, plus employment law, statutory deductions and payslip generation. Entirely separate from the academic record. |
| **Hostel** | Allocation, room inventory, mess billing, leave and gate passes, warden workflows. A facility-management problem with its own data model and no dependency on attendance or internal marks. |
| **Library** | Catalogue, acquisition, circulation, fines, reservations. A well-defined separate product; there is no defensible reason to build it here. |
| **Transport** | Routes, stops, vehicle and driver records, passes, fee linkage. Again a separate operational domain, and the fee linkage would pull in the excluded fees module. |
| **Admissions** | Enquiry, application, document verification, merit lists, seat allocation, counselling rounds, fee payment. This precedes the academic record: it produces the student who then exists in this system. Including it would require modelling applicants who are not yet students, with a different identity and lifecycle. |

### 3.1 The legacy portal and scope

The original single-portal student application is preserved verbatim under
`legacy/bwuweb-portal/`, outside the pnpm workspace globs (`apps/*`, `packages/*`),
never built and never deployed. Its README, models and routes remain for reference.

It implemented **fees**, **exam forms**, **admit cards** and **SGPA** — every one of which
is excluded above — plus a single-portal attendance view, JWT authentication and a
cloudinary upload path. It is kept because it is the system this product replaces: the
data-shape decisions and the screens are useful reference for anyone migrating an
institution from it, and a deletion would remove the only record of what the institution's
previous process actually did.

**It must not be imported, built or deployed.** It is documentation. See
[KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md) for the archival decision and the fact that
no migration path from it is implemented.

## 4. Boundary cases that are easy to get wrong

These are the places where a reasonable implementation produces the wrong answer. Each is
covered by a rule in the code; each is listed here because the rule is non-obvious.

| Boundary case | The trap | The rule |
| --- | --- | --- |
| **A cancelled class** | Treating it as an absence for each student | Cancellation is a **session** property. A cancelled class is excluded from every denominator for every student. It is not a fifth attendance status, because one student cannot be "cancelled" while another is "absent" |
| **No classes conducted yet** | Reporting 0 % attendance | The percentage is **`null`**, never 0. A student three weeks into a term with no classes is not at 0 %, and showing that generates false shortage warnings |
| **Overall attendance across subjects** | Averaging the per-subject percentages | Overall is **Σ attended ÷ Σ conducted**. Averaging lets a subject with one class carry the same weight as one with forty |
| **Late arrival** | Assuming it counts as present | It is policy (`lateCountsAsPresent`, default true). Either way it is stored separately, so changing the policy loses no information |
| **An excused absence** | Assuming it is excluded | It is policy (`excusedExcludedFromConducted`, default true). When excluded, it neither helps nor harms; when counted, it is a conducted class that was not attended |
| **An unmarked assessment** | Scoring `not_graded` as zero | **Never.** It is excluded from the denominator and marks the component incomplete. Scoring it zero tells a student they failed work nobody has looked at, and distorts "best of N" by making the unmarked work look like the weakest performance |
| **An absent student's component** | Treating `absent` as unfinished work | `absent` and `not_submitted` are **decided outcomes**. Under `missingTreatment: "zero"` the component is complete |
| **Class completion** | `graded ÷ total` | Completion is `graded ÷ (graded + notGraded)`. Absent and not-submitted rows are complete outcomes, not outstanding work |
| **A published mark** | Trusting a cache | Publication is re-checked at read time **even on a cache hit**. A cache populated before a withdrawal must not be able to leak a mark |
| **A mark above the maximum** | Relying on the form | Rejected in the domain layer, by the request schema and by the response schema — a single mark above the maximum silently inflates a total |
| **Editing a published assessment's maximum** | Allowing a normal edit | Refused. Changing `maxMarks` retroactively reinterprets every mark already shown to a student. Withdraw the publication first |
| **Four sections of one subject** | Recording attendance against the course definition | All records reference the **offering**. That is the only level at which "who teaches it" and "who is enrolled" have one answer |
| **The same subject twice in one term** | Rejecting it as a duplicate enrolment | The unique key is `(courseOfferingId, studentUserId)`, not `(courseId, studentUserId)`. Cross-section enrolment is a registrar decision, not a schema constraint |
| **Several classes on one day** | A unique index on `(offering, date)` | The unique key includes **slot**, so period 2 and a makeup period 6 can both exist |
| **Two instructors on one session** | Assuming the second save wins | `expectedVersion` returns `CONFLICT` rather than silently overwriting |
| **Deleting a department** | Cascading or blocking | Neither. It is **archived**: it leaves the default lists, and its programmes, courses, offerings, registers and marks remain readable |
| **A dropped enrolment** | Deleting the attendance already recorded | Retained. The classes were held and the student was on the roster when they were. Dropping is recorded with `droppedAt` and `dropReason` |
| **Publishing a half-entered grid** | Allowing it silently | `acknowledgeIncomplete` must be set when any row is `not_graded` |
| **A student's 100 % requirement** | Assuming `sufficient` is reachable | It is not, as the standing rule is currently written: at a 100 % requirement the warning ceiling exceeds 100, so a perfect record classifies as `warning`. A genuine boundary defect — see [KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md) |
| **Recovery advice** | "Attend 300 more classes" | `classesNeededToRecover` is a mathematical bound and is **not term-aware**. It does not know how many classes remain, so the UI must compare it against the sessions left and say "not recoverable this term" when appropriate. That comparison does not exist in the domain layer — accepted debt |
| **Institution vs programme vs offering policy** | Reading one policy row | A unique index enforces **one policy per scope**, and resolution walks offering → programme → institution. A duplicate row would make the requirement depend on document order |
| **A timezone** | Storing a date as an instant | Calendar days are `YYYY-MM-DD` interpreted in the institution's timezone (`institution.timezone`). A report for 8 January means the institution's 8 January |
| **A mark correction** | Updating the row | A correction writes an **immutable revision** in addition to the audit entry. The live row's history must survive independently of a log with its own retention |
| **Fee or examination data appearing in the UI** | Adding "just a small results screen" | Out of scope. The internal total is not a semester result and must never be presented as one |

## 5. Explicit non-claims

- **This product is not an examination system.** It records internal assessment. It does not
  compute SGPA or CGPA, does not produce a grade card, and does not decide progression.
- **This product is not a fee system.** No route handles money.
- **This product is not a learning management system.** No content, no submissions as files,
  no discussion, no gradebook beyond CT-1, CT-2 and assignments.
- **This product is not a timetable system.** `contactHoursPerWeek` exists for planning
  reference only; no timetable is generated or validated.
- **This product does not send email or SMS itself.** Notification delivery in this release
  is in-app. An external delivery channel is a deployment decision and is not implemented —
  see [KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).
- **There is no offline mode.** Attendance marking requires connectivity. A faculty member
  with no signal cannot record a register, and that is a known and accepted limitation of
  this release.
