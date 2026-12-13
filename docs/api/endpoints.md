# API Endpoint Reference

**Status: design intent.** No router, controller or OpenAPI document could be found in
the repository at the time of writing — there is no route registration in `apps/api`.
Every path below is the agreed surface, derived from the request and response schemas in
`packages/contracts/src`, which are **verified**. Read this document as the specification
the implementation must satisfy, not as a description of a running API.

Two things are already fixed and verified:

- **Base path** `/api/v1`, from `API_BASE_PATH` (default `/api/v1`) in
  `apps/api/src/config/env.ts`.
- **Envelope and error contract**, from `packages/contracts/src/common/api.ts`. See
  [conventions.md](conventions.md).

Column meanings:

| Column | Meaning |
| --- | --- |
| **Permission** | The layer-1 check. `—` means a valid session and nothing more. `public` means no session. |
| **Scope** | The layer-2 resource-scope rule. Enforced in the service, after the permission check. See [authorization.md](../architecture/authorization.md). |
| **Query** | The validated query schema from `packages/contracts`, and therefore the exact set of accepted parameters. |

Unless stated otherwise, every list endpoint accepts `page`, `pageSize`, `sortBy` and
`sortDir` (and `search` where a text index exists), returns the paginated envelope, and
supports only the `sortBy` values in its per-endpoint allow-list.

## 1. Authentication

Schemas: `packages/contracts/src/auth.ts`.

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/v1/auth/login` | `public` | — | `loginRequestSchema` | Sign in with email or institutional id; creates a Redis session and sets `ams_sid` and `ams_csrf`. |
| POST | `/api/v1/auth/logout` | `—` | Own session | `emptyBodySchema` | Deletes the current session and clears both cookies. |
| GET | `/api/v1/auth/session` | `—` | Own session | — | Returns the current principal, the CSRF token, the absolute expiry and the degraded flag. |
| POST | `/api/v1/auth/session/refresh` | `—` | Own session | `emptyBodySchema` | Extends the idle window and returns a fresh CSRF token; refuses past the absolute ceiling. |
| GET | `/api/v1/auth/sessions` | `—` | Own sessions | — | Lists the account's live sessions with a `current` flag, for the security page. |
| DELETE | `/api/v1/auth/sessions/:id` | `—` | Own sessions | `idParamSchema` | Signs out one named device. |
| POST | `/api/v1/auth/sessions/revoke-all` | `—` | Own account | `revokeSessionsRequestSchema` | Signs out every device; implemented by bumping `tokenVersion`. |
| POST | `/api/v1/auth/password/change` | `—` | Own account | `changePasswordRequestSchema` | Changes the password, bumps `tokenVersion`, and re-issues the current session. |
| POST | `/api/v1/auth/password/forgot` | `public` | — | `forgotPasswordRequestSchema` | Always `202` with an identical body, whether or not the address exists. |
| POST | `/api/v1/auth/password/reset` | `public` | Token holder | `resetPasswordRequestSchema` | Consumes a single-use reset token, sets the password and destroys every existing session. |

## 2. Accounts and profiles

Schemas: `packages/contracts/src/users.ts`.

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/users/me` | `—` | Own account | — | The signed-in account with its resolved permissions. |
| PATCH | `/api/v1/users/me` | `—` | Own contact fields only | `updateOwnProfileRequestSchema` | Self-service update of phone, guardian contact and photo. Academic placement is not writable. |
| POST | `/api/v1/users/me/email` | `—` | Own account | `changeEmailRequestSchema` | Changes the email after re-entering the current password. |
| GET | `/api/v1/users/me/photo` | `—` | Own account | — | Upload endpoint for the profile photo; bounded size and image types only. |
| GET | `/api/v1/accounts` | `user:read` | Institution-wide | `listAccountsQuerySchema` + `role`, `status` | Paginated account list for administration. |
| GET | `/api/v1/accounts/:id` | `user:read` | Institution-wide | `idParamSchema` | One account including its profile and permission overrides. |
| GET | `/api/v1/students` | `user:read` | Programme, batch or section the caller may read | `listStudentsQuerySchema` | Student list with academic-placement filters. |
| POST | `/api/v1/students` | `user:manage` | Institution-wide | `createStudentRequestSchema` | Creates the account, the profile and optionally the enrolment in one transaction. |
| GET | `/api/v1/students/:id` | `user:read` | Institution-wide | `idParamSchema` | One student profile. |
| PATCH | `/api/v1/students/:id` | `user:manage` | Institution-wide | `updateStudentRequestSchema` | Updates profile and placement. |
| GET | `/api/v1/faculty` | `user:read` | Institution-wide | `listFacultyQuerySchema` | Faculty list. |
| POST | `/api/v1/faculty` | `user:manage` | Institution-wide | `createFacultyRequestSchema` | Creates the account and faculty profile. |
| GET | `/api/v1/faculty/:id` | `user:read` | Institution-wide | `idParamSchema` | One faculty profile. |
| PATCH | `/api/v1/faculty/:id` | `user:manage` | Institution-wide | `updateFacultyRequestSchema` | Updates profile and department. |
| PATCH | `/api/v1/accounts/:id/status` | `user:manage` | Institution-wide | `updateAccountStatusRequestSchema` | Suspends, locks or reactivates; a reason is mandatory for anything but `active`. |
| PUT | `/api/v1/accounts/:id/permissions` | `permission:manage` | Institution-wide | `updateAccountPermissionsRequestSchema` | Sets per-account grants and revocations; a revocation always wins. |
| POST | `/api/v1/accounts/:id/password` | `user:manage` | Institution-wide | `resetAccountPasswordRequestSchema` | Administrative reset; returns a generated temporary password exactly once. |
| GET | `/api/v1/faculty/me/assignments` | `assignment:read` | Own assignments | `teachingAssignmentSummarySchema` list | The signed-in faculty member's teaching assignments with enrolment counts. |

## 3. Academic structure

Schemas: `packages/contracts/src/academic.ts`.

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/structure/tree` | `academic:structure:read` | Institution-wide | — | The whole structure in one payload, for cascading selects. Cached under the `structure` group. |
| GET | `/api/v1/departments` | `academic:structure:read` | Institution-wide | `listDepartmentsQuerySchema` | Department list. |
| POST | `/api/v1/departments` | `academic:structure:manage` | Institution-wide | `createDepartmentRequestSchema` | Creates a department. |
| PATCH | `/api/v1/departments/:id` | `academic:structure:manage` | Institution-wide | `updateDepartmentRequestSchema` | Updates a department. |
| DELETE | `/api/v1/departments/:id` | `academic:structure:manage` | Institution-wide | `reasonSchema` body | **Archives** the department; nothing is deleted. |
| GET | `/api/v1/programmes` | `academic:structure:read` | Institution-wide | `listProgrammesQuerySchema` | Programme list, optionally by department. |
| POST | `/api/v1/programmes` | `academic:structure:manage` | Institution-wide | `createProgrammeRequestSchema` | Creates a programme. |
| PATCH | `/api/v1/programmes/:id` | `academic:structure:manage` | Institution-wide | `updateProgrammeRequestSchema` | Updates a programme. |
| GET | `/api/v1/academic-years` | `academic:structure:read` | Institution-wide | `listAcademicYearsQuerySchema` | Academic years. |
| POST | `/api/v1/academic-years` | `academic:structure:manage` | Institution-wide | `createAcademicYearRequestSchema` | Creates a year; the contractor requires `startDate < endDate`. |
| PATCH | `/api/v1/academic-years/:id` | `academic:structure:manage` | Institution-wide | `updateAcademicYearRequestSchema` | Updates a year; the service re-checks the merged date order. |
| GET | `/api/v1/academic-terms` | `academic:structure:read` | Institution-wide | `listAcademicTermsQuerySchema` | Terms, optionally by year. |
| POST | `/api/v1/academic-terms` | `academic:structure:manage` | Institution-wide | `createAcademicTermRequestSchema` | Creates a term. |
| PATCH | `/api/v1/academic-terms/:id` | `academic:structure:manage` | Institution-wide | `updateAcademicTermRequestSchema` | Updates a term; the academic year is not reassignable. |
| GET | `/api/v1/batches` | `academic:structure:read` | Institution-wide | `listBatchesQuerySchema` | Batches, optionally by programme. |
| POST | `/api/v1/batches` | `academic:structure:manage` | Institution-wide | `createBatchRequestSchema` | Creates a batch. |
| PATCH | `/api/v1/batches/:id` | `academic:structure:manage` | Institution-wide | `updateBatchRequestSchema` | Updates a batch. |
| GET | `/api/v1/sections` | `academic:structure:read` | Institution-wide | `listSectionsQuerySchema` | Sections with a computed `studentCount`; the count is not stored. |
| POST | `/api/v1/sections` | `academic:structure:manage` | Institution-wide | `createSectionRequestSchema` | Creates a section. |
| PATCH | `/api/v1/sections/:id` | `academic:structure:manage` | Institution-wide | `updateSectionRequestSchema` | Updates a section; the batch is not reassignable. |

## 4. Courses and offerings

Schemas: `packages/contracts/src/courses.ts`.

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/courses` | `course:read` | Institution-wide | `listCoursesQuerySchema` | Course definition catalogue (`sortBy` ∈ `createdAt`, `updatedAt`, `code`, `title`, `credits`). |
| POST | `/api/v1/courses` | `course:manage` | Institution-wide | `createCourseRequestSchema` | Creates a course definition. |
| GET | `/api/v1/courses/:id` | `course:read` | Institution-wide | `idParamSchema` | One course definition with a computed `offeringCount`. |
| PATCH | `/api/v1/courses/:id` | `course:manage` | Institution-wide | `updateCourseRequestSchema` | Updates a definition. |
| DELETE | `/api/v1/courses/:id` | `course:manage` | Institution-wide | `reasonSchema` body | Archives a definition. |
| GET | `/api/v1/offerings` | `offering:read` | Faculty: assigned offerings only when `mine=true`; students: their enrolled offerings | `listCourseOfferingsQuerySchema` | Offering list. `mine` restricts to the caller's own assignments. |
| POST | `/api/v1/offerings` | `offering:manage` | Institution-wide | `createCourseOfferingRequestSchema` | Creates an offering and optionally its initial instructor assignments. |
| GET | `/api/v1/offerings/:id` | `offering:read` | Enrolled student, assigned faculty, or administrator | `idParamSchema` | One offering with instructors, credits and enrolment count. |
| PATCH | `/api/v1/offerings/:id` | `offering:manage` | Institution-wide | `updateCourseOfferingRequestSchema` | Updates mode, credits and the scheme or policy override. Rejects an empty change set. |
| DELETE | `/api/v1/offerings/:id` | `offering:manage` | Institution-wide | `reasonSchema` body | Archives an offering. |
| GET | `/api/v1/offerings/:id/roster` | `enrolment:read` | Assigned faculty or administrator | `offeringRosterQuerySchema` | The roster in one request, with the enrolment id needed to write records. Verifies the caller is assigned before returning anything. |

## 5. Faculty assignments

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/faculty-assignments` | `assignment:read` | Own assignments, or institution-wide for an administrator | `listFacultyAssignmentsQuerySchema` | Assignment list with `activeOnly` defaulting to true. |
| POST | `/api/v1/faculty-assignments` | `assignment:manage` | Institution-wide | `createFacultyAssignmentRequestSchema` | Assigns a faculty member; `replaceExisting` confirms replacing the current role holder. |
| POST | `/api/v1/faculty-assignments/:id/end` | `assignment:manage` | Institution-wide | `endFacultyAssignmentRequestSchema` | Ends an assignment with a mandatory reason, preserving it as history. |

## 6. Enrolments

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/enrolments` | `enrolment:read` | Assigned faculty, own enrolments for a student, institution-wide for an administrator | `listEnrolmentsQuerySchema` | Enrolment list. |
| POST | `/api/v1/enrolments` | `enrolment:manage` | Institution-wide | `createEnrolmentsRequestSchema` | Bulk enrols explicit students or the whole section, inside a transaction; reports created, already-enrolled and skipped. |
| POST | `/api/v1/enrolments/drop` | `enrolment:manage` | Institution-wide | `dropEnrolmentsRequestSchema` | Drops up to 2000 enrolments with a reason; recorded history is retained. |

## 7. Attendance

Schemas: `packages/contracts/src/attendance.ts`. All derived values come from
`packages/domain/src/attendance.ts`; see
[attendance-rules.md](../architecture/attendance-rules.md).

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/attendance/sessions` | `attendance:read:any` | Assigned offerings only when `mine=true`; otherwise administrator | `listAttendanceSessionsQuerySchema` | Session list (`sortBy` ∈ `date`, `createdAt`, `updatedAt`), filterable by offering, term, section, faculty, date range, status and submission state. |
| POST | `/api/v1/attendance/sessions` | `attendance:session:create` | Assigned offering | `createAttendanceSessionRequestSchema` | Opens a session for one date and slot. |
| GET | `/api/v1/attendance/sessions/:id` | `attendance:read:any` | Assigned offering | `idParamSchema` | Session detail plus the roster and the effective policy, in one payload for the marking screen. |
| PUT | `/api/v1/attendance/sessions/:id/records` | `attendance:record:write` | Assigned offering | `saveAttendanceRequestSchema` | Saves a draft or submits the roster. `expectedVersion` rejects a stale write with `CONFLICT`. Also creates the session when `session` is supplied. |
| POST | `/api/v1/attendance/sessions/:id/cancel` | `attendance:session:cancel` | Assigned offering | `cancelAttendanceSessionRequestSchema` | Cancels the class with a reason; it is excluded from every denominator for every student. |
| POST | `/api/v1/attendance/sessions/:id/reopen` | `attendance:record:correct` | Assigned offering, inside the correction window | `reasonSchema` body | Returns a submitted session to draft so it can be corrected. Audited as `attendance.session_reopened`. |
| PATCH | `/api/v1/attendance/records/:id` | `attendance:record:correct` | Assigned offering, session not locked | `correctAttendanceRecordRequestSchema` | Corrects one record with a mandatory reason; `expectedVersion` guards concurrency. |
| GET | `/api/v1/attendance/sessions/:id/history` | `attendance:read:any` | Assigned offering | — | The session's change history: creation, roster saves, submission, corrections, cancellation, reopening. |
| GET | `/api/v1/attendance/summary/me` | `attendance:read:self` | Own records only | `attendanceHistoryQuerySchema` filters | The student's overall and per-subject summary with recovery figures and the applied policy. Cached under `summary:student:<id>`. |
| GET | `/api/v1/attendance/history/me` | `attendance:read:self` | Own records only | `attendanceHistoryQuerySchema` (`sortBy` ∈ `date`, `createdAt`) | The student's session-by-session history, including cancelled classes. |
| GET | `/api/v1/attendance/summary/student/:studentUserId` | `attendance:read:any` | Assigned offering, or administrator | `termId` | A faculty member's view of one enrolled student's attendance within their own offering. |
| GET | `/api/v1/attendance/offerings/:offeringId/summary` | `attendance:read:any` | Assigned offering | — | The per-subject summary for the offering drawer. |
| GET | `/api/v1/attendance/offerings/:offeringId/report` | `report:read` | Assigned offering | `listReportsQuerySchema` | The course attendance report: totals, status distribution and every student sorted worst-first. |
| GET | `/api/v1/attendance/reports/shortages` | `report:read` | Institution-wide for an administrator; department for a faculty lead | `listReportsQuerySchema` (`belowThresholdOnly`, `minimumPercentage`) | The shortage list for a scope, with `classesNeededToRecover` per student. |
| GET | `/api/v1/attendance/export` | `attendance:export` | Assigned offering, or the caller's own scope | `exportRequestSchema` with `dataset` ∈ `attendance_register`, `attendance_summary` | CSV stream. Above `INLINE_EXPORT_ROW_LIMIT` (5000) the work is handed to a `data_export` job. |

## 8. Internal assessment

Schemas: `packages/contracts/src/assessments.ts`. Publication rules are in
[assessment-publication.md](../architecture/assessment-publication.md).

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/assessments` | `assessment:read:any` | Assigned offerings when `mine=true`; administrator otherwise | `listAssessmentsQuerySchema` (`sortBy` ∈ `assessmentDate`, `createdAt`, `updatedAt`, `title`, `sequence`; `incompleteOnly`) | Assessment definitions with their completion summary. |
| POST | `/api/v1/assessments` | `assessment:define` | Assigned offering | `createAssessmentRequestSchema` | Creates a CT-1, CT-2 or assignment definition in `draft`. |
| GET | `/api/v1/assessments/:id` | `assessment:read:any` | Assigned offering | `idParamSchema` | One definition with its results summary. |
| PATCH | `/api/v1/assessments/:id` | `assessment:define` | Assigned offering, definition not published | `updateAssessmentRequestSchema` | Updates a draft definition. Rejects an empty change set; a published definition must be withdrawn first. |
| GET | `/api/v1/assessments/:id/grid` | `assessment:read:any` | Assigned offering | — | The marks grid: one row per enrolled student with the current value, `isPublished` and `version`. |
| PUT | `/api/v1/assessments/:id/results` | `assessment:result:write` | Assigned offering; each student must be actively enrolled | `saveAssessmentResultsRequestSchema` | Saves a draft or submits marks. `expectedDefinitionVersion` rejects a save against an edited definition. Returns what changed so the grid can reconcile without a refetch. |
| POST | `/api/v1/assessments/:id/publish` | `assessment:result:publish` | Assigned offering | `publishAssessmentRequestSchema` | Publishes. `acknowledgeIncomplete` guards against publishing a half-entered grid. Returns published count, notified count and incomplete rows. |
| POST | `/api/v1/assessments/:id/unpublish` | `assessment:result:unpublish` | Administrator only | `unpublishAssessmentRequestSchema` | Returns a published assessment to draft with a mandatory reason. |
| POST | `/api/v1/assessments/:id/archive` | `assessment:define` | Assigned offering or administrator | `reasonSchema` body | Archives a definition; results and revisions are retained. |
| PATCH | `/api/v1/assessments/:id/results/:studentUserId` | `assessment:result:correct` | Administrator only | `correctAssessmentResultRequestSchema` | Corrects a published mark with a mandatory reason; writes an immutable revision in addition to the audit entry. |
| GET | `/api/v1/assessments/:id/revisions` | `assessment:read:any` | Assigned offering or administrator | `listAssessmentRevisionsQuerySchema` | The correction history of an assessment. |
| GET | `/api/v1/assessments/revisions/me` | `assessment:read:self` | Own revisions only | `listAssessmentRevisionsQuerySchema` | Corrections to the caller's own marks. |
| GET | `/api/v1/assessments/me` | `assessment:read:self` | Own published results only | `studentAssessmentsQuerySchema` | The student's published results and internal totals. Hard-filters on publication and re-checks at read time even on a cache hit. |
| GET | `/api/v1/assessments/offerings/:offeringId/report` | `report:read` | Assigned offering | — | The course assessment report: per-assessment statistics, students with outstanding marks, and internal totals. |
| GET | `/api/v1/assessments/export` | `assessment:export` | Assigned offering | `exportRequestSchema` with `dataset` ∈ `assessment_marks`, `internal_totals` | CSV stream, or a `data_export` job above the inline row limit. |
| GET | `/api/v1/assessments/scheme` | `settings:read` | Institution-wide, or the offering in scope | `courseOfferingId` optional | The effective scheme and the scope it was resolved from, so the UI can explain a total. |

## 9. Announcements and notifications

Schemas: `packages/contracts/src/announcements.ts`,
`packages/contracts/src/notifications.ts`.

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/announcements` | `announcement:read` | Audience and scope must include the caller | `listAnnouncementsQuerySchema` (`sortBy` ∈ `publishedAt`, `createdAt`, `priority`; `pinnedFirst`, `includeExpired`) | Announcement list with a `read` flag. |
| POST | `/api/v1/announcements` | `announcement:manage` | Faculty: only scopes they are responsible for; administrator: any | `createAnnouncementRequestSchema` | Creates an announcement, optionally publishing immediately. |
| GET | `/api/v1/announcements/:id` | `announcement:read` | Audience and scope must include the caller | `idParamSchema` | One announcement. |
| PATCH | `/api/v1/announcements/:id` | `announcement:manage` | As the create rule | `updateAnnouncementRequestSchema` | Updates an announcement. |
| POST | `/api/v1/announcements/:id/publish` | `announcement:manage` | As the create rule | `emptyBodySchema` | Publishes a draft and fans out notifications. |
| POST | `/api/v1/announcements/:id/archive` | `announcement:manage` | As the create rule | `emptyBodySchema` | Archives an announcement. |
| POST | `/api/v1/announcements/read` | `announcement:read` | Own read receipts | `markAnnouncementReadRequestSchema` | Marks up to 200 announcements read. |
| GET | `/api/v1/notifications` | `—` | Own notifications | `listNotificationsQuerySchema` (`sortBy` ∈ `createdAt`, `priority`; `unreadOnly`, `type`) | The caller's notification inbox. |
| GET | `/api/v1/notifications/unread-count` | `—` | Own notifications | — | The unread count, with an optional breakdown by type. Cached under `unread:<id>` with a 60 s TTL. |
| POST | `/api/v1/notifications/read` | `—` | Own notifications | `markNotificationsReadRequestSchema` | Marks named notifications read, or all unread when the list is omitted. |

## 10. Corrections

Schemas: `packages/contracts/src/corrections.ts`.

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/corrections` | `correction:review` or `mine=true` with `correction:request` | Reviewer: institution-wide; requester: own requests | `listCorrectionRequestsQuerySchema` (`sortBy` ∈ `requestedAt`, `reviewedAt`, `status`; `pendingOnly`, `mine`) | The correction queue. |
| POST | `/api/v1/corrections` | `correction:request` | Assigned offering for the referenced record | `createCorrectionRequestSchema` | Raises a request against a locked attendance record or a published mark, with a typed `proposedValue`. |
| GET | `/api/v1/corrections/:id` | `correction:review` or the requester | As above | `idParamSchema` | One request with its context and review state. |
| POST | `/api/v1/corrections/:id/review` | `correction:review` | Administrator only | `reviewCorrectionRequestSchema` | Approves or rejects with a mandatory note; an approval applies the change and records `appliedAt`. |
| POST | `/api/v1/corrections/:id/withdraw` | `correction:request` | Requester only, while pending | `withdrawCorrectionRequestSchema` | Withdraws a pending request with a reason. |

## 11. Reports and exports

Schemas: `packages/contracts/src/reports.ts`.

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/reports` | `report:read` | Assigned offerings, or a department for a faculty lead, or institution-wide for an administrator | `listReportsQuerySchema` | The available reports for the scope, with `belowThresholdOnly` and `minimumPercentage` filters. |
| POST | `/api/v1/reports/export` | `report:export` | As above | `exportRequestSchema`, `dataset` ∈ `attendance_register`, `attendance_summary`, `assessment_marks`, `internal_totals`, `student_roster`, `enrolment_list`, `audit_log` | CSV stream, or a `data_export` job above `INLINE_EXPORT_ROW_LIMIT`. Audited as `data.exported`. |
| GET | `/api/v1/reports/exports/:jobId` | `report:read` | The job's creator or an administrator | — | Status and progress of an export handed to the worker. |

## 12. Imports

Schemas: `packages/contracts/src/imports.ts`. Imports are always two-phase: **preview**
parses and validates without writing, then **commit** applies the rows that passed.

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/v1/imports/preview` | `user:import` | Institution-wide | `multipart/form-data` CSV, `kind` ∈ `students`, `faculty`, `enrolments`, `faculty_assignments` | Parses and validates up to `MAX_IMPORT_ROWS` (20 000) rows within 8 MiB. Writes nothing; returns the durable preview with row errors, detected columns and a sample. Audited as `import.previewed`. |
| GET | `/api/v1/imports` | `user:import` | Institution-wide | `listImportsQuerySchema` | Import history. |
| GET | `/api/v1/imports/:id` | `user:import` | Institution-wide | `idParamSchema` | One import batch, including its staged rows and errors. |
| POST | `/api/v1/imports/:id/commit` | `user:import` | Institution-wide | `importCommitRequestSchema` | Re-validates against current data and commits. `skipInvalidRows` defaults false so a partially understood file is not imported by accident. Above `IMPORT_INLINE_ROW_LIMIT` (500) the work becomes a `csv_import` job. Audited as `import.committed` or `import.failed`. |
| GET | `/api/v1/imports/:id/status` | `user:import` | Institution-wide | — | Job progress: status, progress, processed rows, total rows. |
| GET | `/api/v1/imports/template/:kind` | `user:import` | Institution-wide | — | A CSV template with the expected headers for the import kind. |

## 13. Jobs

Schemas: `packages/contracts/src/jobs.ts`.

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/jobs` | `job:read` | Administrator only | `listJobsQuerySchema` (`sortBy` ∈ `createdAt`, `runAt`, `updatedAt`, `priority`; `type`, `status`, `failedOnly`) | Background job list. `payloadSummary` only — never the raw payload. |
| GET | `/api/v1/jobs/:id` | `job:read` | Administrator only | `idParamSchema` | One job with its attempts, lease, progress and redacted failure detail. |
| POST | `/api/v1/jobs/:id/retry` | `job:manage` | Administrator only | `retryJobRequestSchema` | Retries a failed job, optionally resetting the attempt counter. Audited as `job.retried`. |
| POST | `/api/v1/jobs/:id/cancel` | `job:manage` | Administrator only | `reasonSchema` body | Cancels a queued or running job. Audited as `job.cancelled`. |
| GET | `/api/v1/jobs/health` | `job:read` | Administrator only | — | Queue health: queued, running, failed, oldest queued timestamp, transport and worker last seen. |

## 14. Audit

Schemas: `packages/contracts/src/audit.ts`.

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/audit-logs` | `audit:read` | Administrator only | `listAuditLogsQuerySchema` (`sortBy` = `at`; `action`, `actorUserId`, `resourceType`, `resourceId`, `from`, `to`, `requestId`, `search`) | Append-only audit listing. There is no create, update or delete route. |
| GET | `/api/v1/audit-logs/:id` | `audit:read` | Administrator only | `idParamSchema` | One audit entry with its field-level diff. |

## 15. Settings

Schemas: `packages/contracts/src/settings.ts`.

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/settings` | `settings:read` | Institution-wide | — | Institutional settings: institution profile, session security, retention, permissions and the shortage message. |
| PATCH | `/api/v1/settings` | `settings:manage` | Institution-wide | `updateInstitutionalSettingsRequestSchema` | Partially updates settings and bumps `revision`. Audited as `settings.updated`. |
| GET | `/api/v1/settings/permissions` | `settings:read` | Institution-wide | — | The role permission matrix, grouped, with the catalogue and labels. |
| PUT | `/api/v1/settings/permissions/:role` | `permission:manage` | Institution-wide | `updateRolePermissionsRequestSchema` | Replaces a role's bundle. A reason is required. Audited as `permissions.role_updated`. |
| GET | `/api/v1/settings/attendance-policies` | `settings:read` | Institution-wide | `scope`, `scopeRefId` | Scoped attendance policies. |
| PUT | `/api/v1/settings/attendance-policies` | `settings:manage` | Institution-wide | `upsertAttendancePolicyRequestSchema` | Creates or replaces the policy for one scope; the unique index enforces one per scope. |
| DELETE | `/api/v1/settings/attendance-policies/:id` | `settings:manage` | Institution-wide | `reasonSchema` body | Archives a policy row so the next scope applies. |
| GET | `/api/v1/settings/assessment-schemes` | `settings:read` | Institution-wide | `scope`, `scopeRefId` | Scoped assessment schemes. |
| PUT | `/api/v1/settings/assessment-schemes` | `settings:manage` | Institution-wide | `upsertAssessmentSchemeRequestSchema` | Creates or replaces the scheme for one scope. Weightages must sum to ≤ 100 % and component keys must be unique. |
| DELETE | `/api/v1/settings/assessment-schemes/:id` | `settings:manage` | Institution-wide | `reasonSchema` body | Archives a scheme row. |
| GET | `/api/v1/settings/effective-policy` | `settings:read` | The offering in scope, or institution-wide | `courseOfferingId` optional | The resolved attendance policy and assessment scheme plus the scope each came from. |

## 16. Dashboards

Schemas: `packages/contracts/src/dashboard.ts`. These are one assembled payload per
screen rather than six or eight REST calls, and they are cached as a unit with a short
TTL. They are additive: every underlying resource still has its own paginated endpoint.

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/dashboard/student` | `attendance:read:self` | Own data only | `termId` optional | Attendance, shortfall subjects, recent published results, announcements and the unread count. TTL 180 s. |
| GET | `/api/v1/dashboard/faculty` | `attendance:read:any` | Own assignments only | `termId` optional | Teaching cards with pending rosters and draft assessments, ranked next actions, recent activity. TTL 120 s. |
| GET | `/api/v1/dashboard/administrator` | `report:read` | Institution-wide | — | Counts, workflow queues, institution attendance summarised and recent audit entries. |

## 17. Health and metadata

| Method | Path | Permission | Scope | Query / body | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/health` | `public` | — | — | Liveness. Does not touch a dependency. |
| GET | `/health/ready` | `public` | — | — | Readiness. Pings MongoDB and, when required, Redis. |
| GET | `/metrics` | `public` in development; restricted to the monitoring network in production | — | — | Prometheus exposition. |
| GET | `/api/v1/openapi.json` | `public` | — | — | The OpenAPI 3.1 document, generated from the maintained contracts. |
| GET | `/docs` | `public` | — | — | Browsable API reference. Must set its own CSP, because the API's default policy forbids loading anything. |
| GET | `/api/v1/meta/enums` | `—` | — | — | The canonical enumerations and labels, so a client never hard-codes a status string. |

## 18. What is missing

Everything above is **design intent**. Two categories of gap are worth stating
explicitly:

1. **No route is implemented.** The contracts, the validation middleware, the error
   handler, the security middleware, the cache, the session store and the metrics
   registry all exist. The routers that would connect them do not. See
   [KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).
2. **The OpenAPI document is not generated.** `GET /api/v1/openapi.json` and `/docs` are
   specified, and `OPENAPI_ENABLED` defaults to true in the configuration, but no
   generator or maintained document could be found. Because the contracts are Zod
   schemas, generation is mechanical — but until it exists, the OpenAPI document is a
   promise rather than an artefact, and this reference is maintained by hand.

One naming inconsistency to settle before implementation: `/api/v1/assessments/me` uses
the collection-plural convention while `/api/v1/dashboard/student` and
`/api/v1/structure/tree` use the singular. Whichever convention is chosen, it should be
applied consistently, because a path is part of the public contract and is the most
expensive thing to change after clients exist.
