# User Journeys

**Status: design intent.** These journeys describe how the product is meant to behave. The
endpoints they exercise are specified in [../api/endpoints.md](../api/endpoints.md) and the
rules they depend on are verified, but **no route is implemented and no web application
exists**, so none of these journeys can currently be performed. They are the specification
for the implementation and the script for the end-to-end suite described in
[../operations/testing.md](../operations/testing.md).

Users are named generically: **S** is a student, **F** a faculty member, **A** an
administrator.

---

## 1. A student checks attendance and acts on a shortage

```mermaid
flowchart TD
    Start([S signs in]) --> Dash["Student dashboard<br/>GET /dashboard/student"]
    Dash --> Q1{"Any subject at or<br/>below the requirement?"}
    Q1 -->|No| Ok["Per-subject cards all show<br/>percentage and standing"]
    Q1 -->|Yes| Warn["Shortfall subjects listed<br/>worst first, each with<br/>classesNeededToRecover"]
    Warn --> Detail["S opens a subject<br/>GET /attendance/offerings/:id/summary"]
    Detail --> Hist["Session-by-session history,<br/>including cancelled classes<br/>and corrections"]
    Hist --> Q2{"Does the advice<br/>make sense<br/>for the term?"}
    Q2 -->|"Needs more classes than remain"| NotRec["UI states the requirement<br/>is not recoverable this term"]
    Q2 -->|Reachable| Plan["S plans which classes to attend"]
    NotRec --> Adviser["S contacts the faculty adviser<br/>outside the system"]
    Plan --> Done([S returns to the dashboard])
    Ok --> Done
    Adviser --> Done
```

1. **S signs in** and lands on the student dashboard, which is a single assembled payload
   (`studentDashboardSchema`) rather than several calls. It carries a `cached` flag, so the
   screen can say "updated N minutes ago" instead of asserting the data is current.
2. **The dashboards shows every subject** with conducted and attended counts, the percentage,
   the standing (`sufficient`, `warning`, `short` or `no_data`) and the requirement that
   applied.
3. **Subjects at or below the requirement are surfaced first**, worst first.
   `shortfallSubjects` is a separate array precisely so the UI does not have to sort and
   filter a client-side copy.
4. **For each short subject the dashboard shows `classesNeededToRecover`** — the number of
   consecutive classes that must be attended to reach the requirement, computed by the
   domain module.
5. **S opens a subject** for the per-offering detail: the counts, the policy that applied and
   the recent session history, including cancelled classes (which are shown but never
   counted) and corrected records (with the correction reason).
6. **The honest reading of the advice.** `classesNeededToRecover` is a mathematical bound and
   is **not term-aware**. If it exceeds the number of sessions remaining in the term, the
   requirement is not reachable this term, and the screen must say so rather than rendering
   "attend 300 more classes". Making that comparison is a known gap in the domain layer; see
   [../KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).
7. **`pending` and `no_data` are distinct from 0 %.** If no class has been conducted, the
   percentage is `null` and the screen says "no classes yet". It must never render a red
   0 %.

**What S must never see:** another student's attendance, a classmate's marks, the class
average, a draft roster, or a percentage derived from an unsubmitted register.

---

## 2. A student reads published CT-1 marks

```mermaid
flowchart TD
    Start([S signs in]) --> Dash["Dashboard shows recent<br/>published results"]
    Dash --> Open["S opens Results for a subject<br/>GET /assessments/me"]
    Open --> Gate{"Is the CT-1 definition<br/>published?"}
    Gate -->|No| Hidden["Nothing is returned for CT-1.<br/>The assessment does not<br/>appear at all"]
    Gate -->|Yes| Show["Mark, outOf, percentage<br/>and publishedAt are shown"]
    Show --> Comp["Component breakdown:<br/>CT-1, CT-2, assignments<br/>with weightage and counted count"]
    Comp --> Total{"Is every component<br/>complete?"}
    Total -->|No| Prov["Total is labelled provisional<br/>with notes naming the<br/>incomplete components"]
    Total -->|Yes| Final["Total shown as 39 / 50 (78%)"]
    Prov --> Done([S understands the figure may change])
    Final --> Done
    Hidden --> Done
```

1. **S opens Results.** The endpoint is `GET /api/v1/assessments/me`, which hard-filters on
   publication.
2. **An unpublished assessment does not appear.** The filter is applied to the **query**, not
   to the response. `ASSESSMENT_NOT_PUBLISHED` exists for a by-id read so that a caller
   cannot learn that an unpublished assessment exists — a 404, not a 403.
3. **For a published assessment, S sees** the status (graded, absent, not submitted or not
   graded), the mark and its maximum for a graded result, the percentage, and `publishedAt`.
4. **The component breakdown** shows each component's weightage, how many assessments
   contributed to the numerator, and whether the component is complete.
5. **The internal total is provisional when any component is incomplete.** It is labelled,
   and the notes name the components holding it up ("Class Test 2, Assignments not fully
   recorded"). Because `not_graded` is excluded from the denominator, the provisional total is
   an **upper bound** — the final figure cannot be higher.
6. **`not_graded` is shown as "Not graded", never as 0.** A student must not be told they
   failed an assessment nobody has marked.
7. **The recurrence check.** Reloading the page after a withdrawal must not resurrect the
   mark. Publication is re-checked at read time even on a cache hit, which is the mechanism
   that guarantees this.

---

## 3. A faculty member marks attendance on desktop and on mobile

```mermaid
flowchart TD
    Start([F signs in]) --> Dash["Faculty dashboard:<br/>teaching cards,<br/>pending rosters, draft assessments"]
    Dash --> Pick["F selects an offering<br/>and today's session"]
    Pick --> Roster["GET /attendance/sessions/:id<br/>returns session, roster and policy<br/>in ONE request"]
    Roster --> Layout{"Screen width?"}
    Layout -->|Desktop| Table["Dense table:<br/>roll, enrolment no., name,<br/>status controls"]
    Layout -->|Mobile| Cards["One card per student,<br/>large status controls,<br/>sticky submit bar"]
    Table --> Mark["F marks present / absent /<br/>late / excused"]
    Cards --> Mark
    Mark --> Q{"Save as draft<br/>or submit?"}
    Q -->|Draft| Draft["PUT .../records mode=draft<br/>Students still see nothing"]
    Q -->|Submit| Conf["F confirms"]
    Conf --> Submit["PUT .../records mode=submit<br/>with expectedVersion"]
    Submit --> Q2{"Version still current?"}
    Q2 -->|No| Conflict["409 CONFLICT:<br/>the register changed on<br/>another device"]
    Q2 -->|Yes| Stored["Records written in a transaction,<br/>session counts updated,<br/>caches invalidated, audit appended"]
    Conflict --> Reload["F reloads, sees the other change,<br/>re-marks the difference"]
    Reload --> Mark
    Draft --> Done([Pending list still shows the session])
    Stored --> Done2([Pending list drops the session])
```

1. **F signs in** and sees the faculty dashboard: one card per teaching assignment with the
   enrolled count, sessions held, draft sessions, last session date, assessment counts,
   class attendance percentage and the number of students below the threshold. The pending
   work is already ranked, so the dashboard answers "what do I do next".
2. **F selects a session.** The session detail returns the session, the **roster with each
   student's current mark** and the effective policy in a single request, so the marking
   screen does not make N+1 calls.
3. **Desktop** renders a dense table. **Mobile** renders one card per student with large
   touch targets and a sticky submit bar, because attendance is marked on a phone in a
   classroom. The responsive rule is in
   [information-architecture.md](information-architecture.md) §6.
4. **F marks the roster.** Four statuses: present, absent, late, excused. A late mark is
   credited as attended only if the policy says so, and it is stored separately either way.
5. **Draft or submit.** `mode: "draft"` persists the marks **without making them visible to
   students** and invalidates nothing — which is deliberate, because drafting is the common
   action and it changes no student-visible figure. `mode: "submit"` makes the register
   authoritative and invalidates every affected student's summary, history and dashboard.
6. **`expectedVersion` protects against the two-device case.** Two instructors editing the
   same register is a real scenario. The second save receives `409 CONFLICT` and the client
   must reload and reconcile rather than silently overwrite.
7. **Submission is synchronous.** The API confirms persistence before responding. A faculty
   member standing in a classroom must know the register is stored; this is why attendance is
   not a background job.
8. **If the class did not happen, F cancels it** instead of marking everyone absent. A
   cancelled session is excluded from every denominator for every student; marking everyone
   absent would wrongly reduce everyone's percentage.
9. **Nothing is lost by marking on a phone.** The roster save is a bulk upsert inside a
   transaction, so a partial save cannot occur.

---

## 4. A faculty member enters and publishes CT-2 marks

```mermaid
flowchart TD
    Start([F signs in]) --> Draft["Dashboard lists draft assessments<br/>with ungraded counts"]
    Draft --> Grid["GET /assessments/:id/grid<br/>one row per enrolled student<br/>with status, marks, version"]
    Grid --> Enter["F enters marks;<br/>rows not touched are not sent"]
    Enter --> Validate{"Mark within the maximum,<br/>and present iff graded?"}
    Validate -->|No| Reject["Row returned in rejected[]<br/>with a message and code"]
    Reject --> Enter
    Validate -->|Yes| Save["PUT /assessments/:id/results<br/>mode=draft, only changed rows"]
    Save --> Recon["Response reports saved, unchanged<br/>and rejected; grid reconciles<br/>without a full refetch"]
    Recon --> Q1{"Any row still<br/>not_graded?"}
    Q1 -->|Yes| Pending["Definition marked incomplete;<br/>dashboard still lists it"]
    Q1 -->|No| Ready["Grid complete"]
    Pending --> Q2{"Publish anyway?"}
    Q2 -->|No| Done1([F continues marking later])
    Q2 -->|Yes| Ack["F must acknowledge incomplete work"]
    Ready --> Publish
    Ack --> Publish["POST /assessments/:id/publish<br/>acknowledgeIncomplete=true"]
    Publish --> Result["Definition published, results stamped,<br/>audit appended, students notified,<br/>caches invalidated"]
    Result --> Done2([Students can now see their CT-2 marks])
```

1. **F sees draft assessments on the dashboard**, each with the number of ungraded rows, so
   the outstanding work is visible without opening each one.
2. **The grid returns one row per enrolled student** with the current status, marks, the
   result id and its `version`, plus the definition and the scheme.
3. **F enters marks.** The client sends only the rows the user actually touched;
   `saveAssessmentResultsRequestSchema` accepts a partial set, which is what makes a bulk
   entry usable.
4. **Each row is validated**: a mark is required exactly when the status is `graded`, it
   cannot be negative, and it cannot exceed the definition's `maxMarks`. A rejected row comes
   back in `rejected[]` with a per-row message and code, and the rest of the save still
   succeeds — a bulk entry must not fail entirely because of one bad cell.
5. **The response reports what changed** (`saved`, `unchanged`, `rejected`) so the grid can
   reconcile in place rather than refetching everything.
6. **Reading the grid is step 5 of the guide.** Each row carries `isPublished`, so a faculty
   member can see which values are already visible to students and which are still drafts.
7. **Publishing is explicit and confirmed.** If any row is `not_graded`, the definition is
   incomplete and the client must send `acknowledgeIncomplete: true`. This is the guard
   against publishing a half-entered grid by accident.
8. **Publication writes** the definition state and `publishedAt`/`publishedBy`, stamps
   `publishedAt` on every result row, appends `assessment.published`, queues an
   `assessment_published` notification per student, and invalidates the `assessments` group
   plus each affected student's domains.
9. **After publication the marks are read-only to F.** A mistake becomes a correction
   request, not an edit. See journey 5.
10. **The publish response reports** `publishedResults`, `notifiedStudents` and
    `incompleteRows`, so F knows exactly what just became visible and to how many people.

---

## 5. A faculty member raises a correction request for a locked record

```mermaid
flowchart TD
    Start([F notices a wrong mark]) --> Open["F opens the record"]
    Open --> Closed{"Is the record<br/>still editable?"}
    Closed -->|"Yes — inside the correction window"| Direct["PATCH the record with a reason<br/>and expectedVersion"]
    Direct --> Audited["Audit: attendance.record_corrected<br/>Record keeps correctedBy<br/>and correctionReason"]
    Closed -->|"No — locked or already published"| Req["F opens 'Request a correction'"]
    Req --> Form["F states the proposed value<br/>(typed, not free text) and a reason"]
    Form --> Create["POST /corrections"]
    Create --> Pending["Status: pending.<br/>Audit: correction.requested.<br/>F can still withdraw it"]
    Pending --> Review["A reviewer sees it in the queue<br/>with current vs proposed value"]
    Review --> Decision{"Approve or reject?"}
    Decision -->|Reject| Rejected["Status: rejected with a note.<br/>Nothing changes. F is notified."]
    Decision -->|Approve| Applied["Status: approved, applied.<br/>Record version incremented,<br/>revision written if it was a mark,<br/>audit: correction.approved"]
    Applied --> Notify["F is notified; the student's<br/>view updates"]
    Pending --> Withdraw["F withdraws with a reason"]
    Withdraw --> Withdrawn["Status: withdrawn"]
    Rejected --> Done([Nothing was changed])
    Notify --> Done2([The record is correct])
    Withdrawn --> Done
    Audited --> Done2
```

1. **The correction window.** Attendance records are directly correctable by the assigned
   faculty member inside `correctionWindowHours` (default 72). Beyond it, or once the session
   is locked, direct editing is refused with `RECORD_LOCKED`.
2. **Published marks are never directly correctable by faculty**, regardless of the window;
   the permission is administrator-only.
3. **F raises a request** with a **typed proposed value** — `{ status, marks }`, not free
   text — so an approval can be applied mechanically without re-interpretation and the
   reviewer can see exactly what would change.
4. **The request carries human-readable context** (student name, enrolment number, course,
   session date or assessment title, the current value and the maximum) so a reviewer does
   not have to open the record to decide.
5. **While pending, F may withdraw it** with a reason.
6. **An administrator reviews it.** `reviewCorrectionRequestSchema` requires a `reviewNote`
   for **both** approval and rejection, so the decision is always explained.
7. **On approval**, the change is applied to the record, `appliedAt` is set, the record's
   `version` is incremented, `correctedBy` and `correctionReason` are written, and — for a
   mark — an immutable `assessment_result_revisions` row is written **in addition** to the
   audit entry.
8. **On rejection**, nothing is changed and the audit entry records the rejection with its
   note.
9. **The student is not involved in the workflow.** The correction is between the institution
   and its record. The student sees the corrected value; the process of correcting it does
   not require their action.

---

## 6. An administrator enrols a section into an offering

```mermaid
flowchart TD
    Start([A opens the offering]) --> Pick["A chooses 'Enrol students'"]
    Pick --> Mode{"Two ways, as registrars work"}
    Mode -->|Explicit list| Select["A selects individual students<br/>or pastes enrolment numbers"]
    Mode -->|Whole section| Whole["A chooses 'enrol the whole section'"]
    Whole --> Resolve["Server resolves the section's<br/>active students inside a transaction"]
    Select --> Post
    Resolve --> Post["POST /enrolments"]
    Post --> Tx["One transaction:"]
    Tx --> Dedupe["Skip students already enrolled<br/>(unique courseOfferingId + studentUserId)"]
    Dedupe --> Check["Skip students not active,<br/>or not in the offering's section<br/>unless explicitly listed"]
    Check --> Create["Create the rest"]
    Create --> Report["Response reports created,<br/>alreadyEnrolled and skipped[]<br/>with a reason per student"]
    Report --> Audit["Audit: enrolment.created"]
    Audit --> Cache["Roster and report caches invalidated"]
    Cache --> Done([Roster now shows the new students])
```

1. **Bulk enrolment accepts either explicit student identifiers or "every active student in
   this section"**, which is how a registrar actually works. The section is resolved
   server-side **inside a transaction**, so a student enrolled concurrently elsewhere cannot
   produce a duplicate.
2. **The unique index `(courseOfferingId, studentUserId)` is the final protection.** The API
   checks first and returns a structured result; the index catches the race.
3. **Nothing fails the whole batch.** Already-enrolled students are counted as
   `alreadyEnrolled`, and unusable students come back in `skipped[]` with a reason each. A
   registrar enrolling 200 students needs to see which 3 were skipped and why, not a 409.
4. **The enrolment is audited** as `enrolment.created`, and the affected rosters, reports and
   dashboards are invalidated.
5. **Dropping is a separate operation** and is never a delete: `enrolmentStatusSchema` is
   `active | dropped | completed`, with `droppedAt` and `dropReason`. Attendance and marks
   already recorded remain, because the classes were held and the student was on the roster
   at the time.
6. **A section is not the roster.** Enrolling the whole section takes the section's members
   at that moment; a student who joins the section later is not retroactively enrolled on the
   offering, which is correct — they were not in the class.
7. **Capacity is advisory.** A section's `capacity` is recorded and displayed; it does not
   block an enrolment, because an institution routinely exceeds a nominal capacity and the
   alternative is a registrar unable to record a legitimate student.

---

## 7. An administrator imports students from CSV and resolves row errors

```mermaid
flowchart TD
    Start([A downloads the template]) --> Fill["A fills the CSV with<br/>fullName, email, enrollmentNumber,<br/>programmeCode, batchCode, sectionCode,<br/>admissionYear (+ optional columns)"]
    Fill --> Upload["POST /imports/preview<br/>multipart CSV, kind=students"]
    Upload --> Limits{"Within 8 MiB and<br/>20000 rows?"}
    Limits -->|No| TooBig["413 PAYLOAD_TOO_LARGE<br/>or a row-count rejection.<br/>Nothing written."]
    Limits -->|Yes| Parse["Parse and validate. NOTHING is written."]
    Parse --> Errors{"Any row errors?"}
    Errors -->|Yes| Table["Preview lists every error with<br/>row, column, code, message<br/>and the offending value"]
    Table --> Fix["A fixes the CSV in a spreadsheet<br/>and re-uploads, OR<br/>debugs continuation below"]
    Errors -->|No| Preview
    Fix --> Upload
    Preview["Preview is durable:<br/>totalRows, validRows, errorRows,<br/>duplicateRows, detected columns,<br/>sample rows, committable"] --> Decide{"Commit?"}
    Decide -->|"Not yet"| Hold["The preview expires;<br/>nothing was created"]
    Decide -->|"skipInvalidRows"| Partial["A explicitly accepts partial import"]
    Decide -->|All valid| Commit["POST /imports/:id/commit"]
    Partial --> Commit
    Commit --> Revalidate["Re-validate against CURRENT data:<br/>another administrator may have<br/>created the same enrolment number"]
    Revalidate --> Scale{"Rows above<br/>IMPORT_INLINE_ROW_LIMIT?"}
    Scale -->|"No — ≤ 500"| Inline["Committed inline"]
    Scale -->|Yes| Job["Becomes a csv_import job;<br/>A tracks it via job status"]
    Inline --> Result["Summary: created, updated,<br/>skipped, failed, errorCount"]
    Job --> Progress["GET /imports/:id/status<br/>shows progress and processed rows"]
    Progress --> Result
    Result --> Creds["Generated temporary passwords<br/>returned ONCE, immediately"]
    Creds --> Done([A distributes credentials securely])
```

1. **Imports are always two-phase.** Preview parses and validates **without writing
   anything**; commit applies the rows that passed. A single-phase import that half-succeeds
   is the worst outcome, because the operator cannot tell what to re-run.
2. **The preview is durable**, stored server-side with an expiry, so the commit does not trust
   a client-supplied payload.
3. **Row errors are specific.** Each carries the 1-based row number (excluding the header),
   the column, a machine-readable code (`missing_required`, `invalid_format`,
   `duplicate_in_file`, `duplicate_existing`, `unknown_reference`, `ambiguous_reference`,
   `out_of_range`, `too_long`), a message and the offending value truncated.
   `duplicate_in_file` and `duplicate_existing` are deliberately separate: the first is the
   operator's own CSV, the second is the database.
4. **Column mapping is reported.** `detectedColumns`, `missingColumns` and `unknownColumns`
   let the operator confirm the file was interpreted as intended before committing.
5. **A sample of valid rows is shown**, so the operator does a confidence check rather than
   committing blind.
6. **`skipInvalidRows` defaults to false**, so a partially understood file is not imported by
   accident. Setting it is an explicit decision.
7. **Commit re-validates against current data.** Between preview and commit another
   administrator may have created the same enrolment number. The check is at commit time,
   not preview time.
8. **Large imports become jobs.** Above `IMPORT_INLINE_ROW_LIMIT` (500) the work becomes a
   `csv_import` job, and the operator tracks progress rather than holding a request open.
9. **Generated credentials are returned exactly once**, immediately after a commit that
   created accounts. `requitePasswordChange` defaults to true, so a temporary credential
   cannot become permanent. **The system does not email them** — distribution is the
   operator's responsibility, and it is a real operational task, not an afterthought.
10. **The import is audited** as `import.previewed`, `import.committed` or `import.failed`.
11. **No real student data enters a test or a seed.** Fixtures are synthetic; see
    [../operations/testing.md](../operations/testing.md) §6.

---

## 8. An administrator reviews and approves a correction

```mermaid
flowchart TD
    Start([A opens the correction queue]) --> List["GET /corrections?pendingOnly=true<br/>oldest pending first"]
    List --> Pick["A opens a request"]
    Pick --> Context["Sees the record context:<br/>student, course, session/assessment,<br/>CURRENT value, MAXIMUM"]
    Context --> Proposed["Sees the PROPOSED value<br/>as a typed payload,<br/>and the requester's reason"]
    Proposed --> Verify{"Can A independently<br/>verify the claim?"}
    Verify -->|"Consult the register,<br/>the mark sheet, the student"| Decide
    Verify -->|"Cannot"| Ask["A asks the requester<br/>or the department"]
    Ask --> Decide{"Approve or reject?"}
    Decide -->|Reject| Reject["POST .../review decision=reject<br/>reviewNote MANDATORY"]
    Reject --> RejAudit["Status rejected.<br/>Nothing changes.<br/>Audit: correction.rejected"]
    Decide -->|Approve| Approve["POST .../review decision=approve<br/>reviewNote MANDATORY"]
    Approve --> Apply{"applyImmediately?"}
    Apply -->|Yes| Write["Apply the change in a transaction"]
    Apply -->|No| Later["Record the approval;<br/>apply separately"]
    Write --> Version["Record version incremented;<br/>correctedBy and correctionReason set"]
    Version --> Rev{"Was it a published mark?"}
    Rev -->|Yes| Revision["Write an immutable<br/>assessment_result_revisions row"]
    Rev -->|No| Skip["Attendance: the audit log<br/>and the record fields are enough"]
    Revision --> Audit
    Skip --> Audit["Audit: correction.approved"]
    Audit --> Notify["Requester notified;<br/>affected caches invalidated;<br/>the student sees the new value"]
    RejAudit --> Done([Queue item resolved])
    Later --> Done
    Notify --> Done
    Later --> Done
```

1. **The queue is oldest-pending-first**, so a request cannot be starved by newer ones.
2. **A reviewer sees current versus proposed** without opening the record, which is what the
   denormalised `context` block on the request exists for.
3. **A review note is mandatory for both outcomes.** An approval without an explanation is as
   useless to the next maintainer as a rejection without one.
4. **Approval applies the change mechanically** because `proposedValue` is typed rather than
   free text. The reviewer is approving a specific, unambiguous change.
5. **A published mark's correction writes an immutable revision** in addition to the audit
   entry. Correction history must survive independently of a log with its own retention.
6. **The record's `version` is incremented**, so a client holding a stale copy will be told
   `CONFLICT` rather than silently overwriting.
7. **The requester is notified** (`correction_update`) and the affected caches are
   invalidated, so the student sees the corrected value on their next read.
8. **There is no second-approver rule in this release.** One administrator with
   `correction:review` can both review and apply. That is an accepted limitation and is
   recorded in [../KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md); the compensating control is
   that the action is fully audited and the requester is notified.
9. **An administrator can correct a mark directly** without a request, using
   `assessment:result:correct`. That path is also fully audited and also writes a revision.
   The request workflow exists so that the *person who recorded the mark* has a route that
   does not require an administrator's direct action.

---

## 9. An administrator investigates an audit trail

```mermaid
flowchart TD
    Start(["A receives a complaint:<br/>'my attendance changed'"]) --> Q1{"Does the student have<br/>a request id or a date?"}
    Q1 -->|"Request id"| ByReq["GET /audit-logs?requestId=..."]
    Q1 -->|"Approximate date"| ByActor["Filter by actorUserId,<br/>resourceType, action and date range"]
    ByActor --> Narrow["Narrow by action:<br/>attendance.record_corrected,<br/>attendance.roster_submitted,<br/>correction.approved"]
    ByReq --> Narrow
    Narrow --> Rows["Each entry shows actor, action,<br/>resource, field-level before/after,<br/>reason, requestId, IP, user agent, time"]
    Rows --> Reconstruct["Reconstruct the sequence:<br/>who changed what, when,<br/>from where and why"]
    Reconstruct --> Q2{"Was the change<br/>authorised?"}
    Q2 -->|"Yes — a correction was<br/>requested and approved"| Explain["A can explain the change<br/>to the student with the reason"]
    Q2 -->|"Yes but inappropriate"| Governance["A governance matter,<br/>not a technical one.<br/>The audit proves it happened."]
    Q2 -->|"No — no corresponding<br/>correction or permission"| Incident["Potential unauthorised<br/>modification: escalate"]
    Explain --> AlsoCheck["Cross-check the record itself:<br/>correctedAt, correctedBy,<br/>correctionReason, version"]
    Incident --> AlsoCheck
    Governance --> AlsoCheck
    AlsoCheck --> Q3{"Was it a published mark?"}
    Q3 -->|Yes| Rev["GET /assessments/:id/revisions:<br/>previousStatus, previousMarks,<br/>newStatus, newMarks, reason, changedBy"]
    Q3 -->|No| Done([Conclusion recorded])
    Rev --> Done
```

1. **The audit log is append-oriented.** Entries are created by the application and there is
   **no update or delete route**. Veracity matters more than completeness.
2. **An entry records what actually changed**, as a field-level diff (`field`, `before`,
   `after`), not a snapshot. Free text is truncated to 500 characters and arrays to 20
   entries, so an entry describes what happened without becoming a second copy of the record.
3. **An entry records who and from where**: `actor`, `actorRole`, IP address, user agent, and
   the `requestId` that ties it to the request and to the API log line. `actorRole` is
   preserved even if the account is later changed, for accountability.
4. **The action catalogue is fixed.** `AUDIT_ACTIONS` is 54 values, so "show me every
   publication and every withdrawal" is an exact filter rather than a text search.
5. **`reason` is captured where a reason is mandatory**: a cancellation, a correction, a
   withdrawal, a status change, an end of assignment. An investigation can therefore answer
   "why", not only "what".
6. **Two independent records for marks.** The audit log and
   `assessment_result_revisions` are separate, so a correction to a published mark is
   reconstructible even if one is archived or purged under its own retention.
7. **The record itself carries its own history**: `correctedAt`, `correctedBy`,
   `correctionReason`, `revisionCount`, `lastCorrectionReason` and an integer `version`. An
   investigator does not have to rely solely on the log.
8. **Search is indexed.** `{resourceType, resourceId, at}`, `{actorUserId, at}`,
   `{action, at}` and `{requestId}` support the four questions an investigation actually asks:
   what happened to this record, what did this person do, who did this kind of action, and
   what happened in this request.
9. **The audit log is not a substitute for governance.** It proves what happened and by whom.
   It does not prevent an administrator with legitimate authority from making an
   inappropriate change. That is why the security model lists insider misuse as a residual
   risk with a governance control rather than a technical one.
10. **Audit retention is configurable** (`auditLogRetentionDays`, default 1825 days, `0`
    disables purge). An investigation reaching further back than the retention window is
    answered from a backup, which is another reason backups must exist.

---

## Cross-journey invariants

These hold in every journey above and are the properties an end-to-end test should assert
across all of them.

| Invariant | Why |
| --- | --- |
| A student never sees another student's data, at any endpoint, under any parameter | Student-scoped reads take the identity from the session, never from a query parameter |
| A student never sees an unpublished mark, including through a warm cache | The query filters on publication and the cache read re-checks it |
| Faculty authority is derived from an active assignment to the offering | The resource-scope layer, not the permission layer |
| A permission denial and a scope denial are distinguishable by error code | `PERMISSION_DENIED` versus `SCOPE_DENIED` |
| No operation deletes an academic record | Archiving only; `DELETE` means archive |
| Every consequential mutation is audited with a reason | The audit log is the record of what happened |
| A stale write is refused rather than silently applied | `expectedVersion` and `CONFLICT` |
| No route handles money, examinations, hostel, library, transport or admissions | Out of scope; see [scope.md](scope.md) |
