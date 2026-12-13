# Database Schema

**Status:** mixed. `users`, `institutional_settings`, `attendance_policies` and
`assessment_schemes` are **verified** against
`apps/api/src/modules/users/user.model.ts`,
`apps/api/src/modules/settings/settings.model.ts` and
`apps/api/src/infra/db/schema-conventions.ts`. All other collection definitions are
**design intent** derived from `packages/contracts/src`; the Mongoose models for them
could not be found in the repository at the time of writing. This is recorded in
[KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).

## 1. Shared conventions

Every collection uses `baseSchemaOptions` from
`apps/api/src/infra/db/schema-conventions.ts` (verified):

| Option | Value | Reason |
| --- | --- | --- |
| `timestamps` | `true` | Every document carries `createdAt` and `updatedAt`. |
| `versionKey` | `false` | Mongoose `__v` is not used. Optimistic concurrency uses an explicit `version` field that the client receives and echoes. |
| `minimize` | `false` | Prevents Mongoose stripping empty objects, which would make a stored shape depend on its values and break aggregation pipelines addressing nested fields. |
| `strict` | `'throw'` | A field the schema does not know is an error, not silent data loss. A typo such as `attendenceStatus` surfaces at the point of the bug. |
| `toJSON` / `toObject` | `virtuals: false, getters: false` | Documents are never serialised directly; DTO mapping is explicit. |

Reusable field groups:

| Group | Fields |
| --- | --- |
| `versionField` | `version: Number, required, default 0, min 0` |
| `archiveFields` | `status` (`active` \| `archived`, default `active`), `archivedAt`, `archivedBy`, `archiveReason` (max 500) |
| `actorFields` | `createdBy`, `updatedBy` (ObjectId ref `User`, nullable) |

All instants are stored as BSON dates and transmitted as UTC ISO-8601 strings.
All calendar days are stored as `YYYY-MM-DD` and interpreted in the institution's
timezone (`institution.timezone`, default `Asia/Kolkata`).

## 2. Collection summary

The `COLLECTIONS` registry (verified) declares **29** names. The project brief
described 22 and listed 28; the differences are recorded in
[KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).

| # | Collection | Verified | Purpose |
| --- | --- | --- | --- |
| 1 | `users` | yes | Every principal: student, faculty, administrator |
| 2 | `student_profiles` | no | Student identity and academic placement |
| 3 | `faculty_profiles` | no | Faculty identity and department |
| 4 | `password_reset_tokens` | no | Single-use, short-lived reset credentials |
| 5 | `departments` | no | Academic owner of subjects |
| 6 | `programmes` | no | Degree programme |
| 7 | `academic_years` | no | Institutional session |
| 8 | `academic_terms` | no | Teaching period inside a year |
| 9 | `batches` | no | Cohort admitted together |
| 10 | `sections` | no | Teaching group inside a batch |
| 11 | `courses` | no | **Course definition** — reusable subject |
| 12 | `course_offerings` | no | **Course offering** — subject for one section in one term |
| 13 | `faculty_assignments` | no | Who teaches an offering |
| 14 | `enrolments` | no | Who is enrolled on an offering |
| 15 | `attendance_sessions` | no | One held or cancelled class |
| 16 | `attendance_records` | no | One student's mark against one session |
| 17 | `assessment_definitions` | no | CT-1, CT-2 or assignment |
| 18 | `assessment_results` | no | One student's outcome on one assessment |
| 19 | `assessment_result_revisions` | no | Immutable correction history |
| 20 | `announcements` | no | Targeted institutional notices |
| 21 | `announcement_reads` | no | Per-user read receipts |
| 22 | `notifications` | no | Durable per-user messages |
| 23 | `correction_requests` | no | Requests to change locked records |
| 24 | `audit_logs` | no | Append-only action record |
| 25 | `institutional_settings` | yes | Singleton configuration document |
| 26 | `attendance_policies` | yes | Scoped attendance rule sets |
| 27 | `assessment_schemes` | yes | Scoped internal-assessment weightings |
| 28 | `import_batches` | no | Durable two-phase CSV staging |
| 29 | `jobs` | no | Authoritative background-job record |

## 3. Accounts

### 3.1 `users` — verified

One collection holds every principal. They authenticate identically, and a person can
legitimately hold more than one role (a faculty member who is also a programme
coordinator). Role-specific data lives in the profile collections, keyed by user id,
which keeps the authentication document small and free of academic detail.

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `_id` | ObjectId | yes | primary | |
| `email` | string | yes | unique `uniq_email` | trimmed, lowercased, max 254 |
| `passwordHash` | string | no | — | `select: false`; null only for an account created before a password is issued |
| `name` | string | yes | text | trimmed, max 120 |
| `roles` | string[] | yes | compound, multikey | enum `student` \| `faculty` \| `admin`; validator requires length ≥ 1 |
| `primaryRole` | string | yes | — | enum; the portal the account lands in, stored rather than derived |
| `status` | string | yes | compound | enum `active` \| `invited` \| `suspended` \| `locked`; default `invited` |
| `statusReason` | string | no | — | max 300; surfaced to the holder on their next sign-in attempt |
| `mustChangePassword` | boolean | yes | — | default `true` |
| `tokenVersion` | number | yes | — | default 0, min 0; bumped on password change, role change, suspension or explicit sign-out-everywhere |
| `failedLoginAttempts` | number | yes | — | default 0, min 0 |
| `lockedUntil` | Date | no | — | null; the login throttle sets it |
| `lastLoginAt` | Date | no | — | null |
| `lastLoginIp` | string | no | — | max 64 |
| `passwordChangedAt` | Date | no | — | null |
| `permissionOverrides.granted` | string[] | yes | — | default `[]`; per-account additions |
| `permissionOverrides.revoked` | string[] | yes | — | default `[]`; per-account removals, which always win |
| `createdBy` / `updatedBy` | ObjectId | no | — | ref `User` |
| `createdAt` / `updatedAt` | Date | yes | `status_created` uses createdAt | timestamps |

Indexes (verified):

| Index | Keys | Options |
| --- | --- | --- |
| `uniq_email` | `{ email: 1 }` | unique |
| `roles_status` | `{ roles: 1, status: 1 }` | multikey; serves "all active faculty" |
| `status_created` | `{ status: 1, createdAt: -1 }` | administrator account lists |
| `user_text` | `{ name: "text", email: "text" }` | weights `{ name: 10, email: 5 }` |

### 3.2 `student_profiles` — design intent

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `_id` | ObjectId | yes | primary | |
| `userId` | ObjectId | yes | unique | ref `User` |
| `enrollmentNumber` | string | yes | unique | the student's institutional identifier; also a sign-in identifier |
| `fullName` | string | yes | text | denormalised for roster and list rendering |
| `email` | string | no | — | |
| `phone` | string | no | — | matches `/^[+0-9()\- ]{6,20}$/` |
| `dateOfBirth` | string | no | — | `YYYY-MM-DD` |
| `guardianName` | string | no | — | max 120 |
| `guardianPhone` | string | no | — | used for attendance escalation |
| `photoUrl` | string | no | — | max 2048, URL |
| `admissionYear` | number | no | — | 1900–2200 |
| `programmeId` | ObjectId | yes | compound | ref `Programme` |
| `batchId` | ObjectId | yes | compound | ref `Batch` |
| `sectionId` | ObjectId | yes | compound | ref `Section` |
| `rollNumber` | string | no | — | roll number within the section, for stable ordering |
| `status` | string | yes | compound | enum `active` \| `graduated` \| `withdrawn` \| `archived` |
| `createdAt` / `updatedAt` | Date | yes | — | timestamps |

Indexes: unique `enrollmentNumber`; unique `userId`; `{ sectionId: 1, status: 1 }`;
`{ programmeId: 1, batchId: 1, sectionId: 1 }`; text index on `fullName`.

**Data minimisation.** There is deliberately no national identifier, no address, no
category or caste field and no bank detail. The portal needs an identity, a way to
contact the student, and a guardian contact for attendance escalation. See
[security-model.md](security-model.md).

### 3.3 `faculty_profiles` — design intent

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `userId` | ObjectId | yes | unique | ref `User` |
| `employeeCode` | string | yes | unique | also a sign-in identifier |
| `fullName` | string | yes | text | |
| `email` / `phone` | string | no | — | |
| `designation` | string | no | — | max 80 |
| `joiningDate` | string | no | — | `YYYY-MM-DD` |
| `photoUrl` | string | no | — | |
| `departmentId` | ObjectId | yes | compound | ref `Department` |
| `status` | string | yes | compound | `active` \| `archived` |
| `createdAt` / `updatedAt` | Date | yes | — | timestamps |

### 3.4 `password_reset_tokens` — design intent

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `userId` | ObjectId | yes | compound | ref `User` |
| `tokenHash` | string | yes | unique | lowercase hex SHA-256 of the token; the token itself is never stored |
| `expiresAt` | Date | yes | TTL | short-lived |
| `usedAt` | Date | no | — | null; a used token is rejected |
| `requestedIp` | string | no | — | |
| `createdAt` | Date | yes | — | |

SHA-256 rather than Argon2 is correct here: a 256-bit random token has no guessable
structure, so a slow KDF would add latency without adding resistance
(`apps/api/src/infra/crypto/tokens.ts`, verified).

## 4. Academic structure

All five structure collections below share `archiveFields` and are validated by
`packages/contracts/src/academic.ts`.

### 4.1 `departments`

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `code` | string | yes | unique | uppercase, 2–16 |
| `name` | string | yes | text | 3–160 |
| `shortName` | string | no | — | max 40 |
| `headFacultyId` | ObjectId | no | — | ref `User` |
| `status`, `archivedAt`, `archivedBy`, `archiveReason` | mixed | yes/– | `status` | archive lifecycle |

### 4.2 `programmes`

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `code` | string | yes | unique | uppercase, 2–24 |
| `name` | string | yes | — | 3–160 |
| `departmentId` | ObjectId | yes | yes | ref `Department` |
| `durationYears` | number | yes | — | 1–8 |
| `totalTerms` | number | no | — | 1–16, nullable |
| archive fields | mixed | — | `status` | |

### 4.3 `academic_years`

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `code` | string | yes | unique | 4–16 |
| `name` | string | yes | — | 4–60 |
| `startDate` / `endDate` | string | yes | — | `YYYY-MM-DD`; the create contract refines `startDate < endDate` |
| `isCurrent` | boolean | yes | partial unique | default false; at most one current year |
| archive fields | mixed | — | `status` | |

### 4.4 `academic_terms`

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `academicYearId` | ObjectId | yes | compound | ref `AcademicYear`; omitted from the update contract |
| `code` | string | yes | compound unique | 2–24 |
| `name` | string | yes | — | 2–80 |
| `sequence` | number | yes | — | 1–12 |
| `startDate` / `endDate` | string | yes | — | `YYYY-MM-DD`; create contract refines ordering |
| `isCurrent` | boolean | yes | partial unique | at most one current term institution-wide |
| archive fields | mixed | — | `status` | |

Unique `{ academicYearId: 1, code: 1 }`. The "at most one current term" rule is the
one the administrator dashboard relies on to know which term to summarise.

### 4.5 `batches`

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `code` | string | yes | compound unique | 2–32 |
| `name` | string | yes | — | 2–80 |
| `programmeId` | ObjectId | yes | compound | ref `Programme` |
| `admissionYear` | number | yes | — | 1900–2200 |
| `expectedGraduationYear` | number | no | — | 1900–2300 |
| archive fields | mixed | — | `status` | |

### 4.6 `sections`

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `batchId` | ObjectId | yes | compound unique | ref `Batch`; omitted from the update contract |
| `code` | string | yes | compound unique | 2–32 |
| `name` | string | yes | — | 1–60 |
| `capacity` | number | no | — | 1–2000 |
| `advisorFacultyId` | ObjectId | no | — | ref `User` |
| `studentCount` | — | — | — | **Not stored.** Computed by the API from active enrolments, as documented on `sectionDtoSchema`. |
| archive fields | mixed | — | `status` | |

## 5. Courses and teaching

### 5.1 `courses` (course definition)

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `code` | string | yes | unique | uppercase, 2–24 |
| `title` | string | yes | text | 2–200 |
| `description` | string | no | — | max 2000 |
| `departmentId` | ObjectId | yes | compound | ref `Department` |
| `credits` | number | yes | — | 0–30 |
| `courseType` | string | yes | — | `theory` \| `practical` \| `project` \| `tutorial`, default `theory` |
| `contactHoursPerWeek` | number | no | — | 0–40; timetable planning only |
| `offeringCount` | — | — | — | **Not stored.** Computed by the API. |
| archive fields | mixed | — | `status` | |

### 5.2 `course_offerings` (course offering)

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `courseId` | ObjectId | yes | compound unique | ref `Course` |
| `termId` | ObjectId | yes | compound unique | ref `AcademicTerm` |
| `sectionId` | ObjectId | yes | compound unique | ref `Section` |
| `mode` | string | yes | — | `lecture` \| `lab` \| `tutorial` \| `project`, default `lecture` |
| `credits` | number | no | — | 0–30; overrides the course definition when present |
| `assessmentSchemeOverride` | object | no | — | an embedded `AssessmentScheme`, or null |
| `attendancePolicyOverrideId` | ObjectId | no | — | ref `AttendancePolicy`, or null |
| `enrolledCount` | — | — | — | **Not stored.** Computed from `enrolments`. |
| archive fields | mixed | — | `status` | |

Unique `{ termId, sectionId, courseId, mode }` — the same subject may be offered
once per mode to a section in a term, but not twice.

### 5.3 `faculty_assignments`

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `courseOfferingId` | ObjectId | yes | compound partial unique | ref `CourseOffering` |
| `facultyUserId` | ObjectId | yes | compound | ref `User` |
| `role` | string | yes | compound partial unique | `primary` \| `co_faculty` |
| `assignedAt` | Date | yes | — | |
| `assignedBy` | ObjectId | no | — | ref `User` |
| `isActive` | boolean | yes | compound | default true |
| `endedAt` | Date | no | — | |
| `endReason` | string | no | — | required by `endFacultyAssignmentRequestSchema` when ending |

Unique **partial** `{ courseOfferingId: 1, role: 1 }` where `isActive: true`. The
partial filter is what allows history: ending an assignment deactivates it, and a
replacement can then hold the same role as a new document.
`createCourseOfferingRequestSchema` also refuses a request that puts two people in
the same role.

### 5.4 `enrolments`

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `courseOfferingId` | ObjectId | yes | **unique compound** | ref `CourseOffering` |
| `studentUserId` | ObjectId | yes | **unique compound** | ref `User` |
| `status` | string | yes | compound | `active` \| `dropped` \| `completed` |
| `enrolledAt` | Date | yes | — | |
| `enrolledBy` | ObjectId | no | — | ref `User` |
| `droppedAt` | Date | no | — | |
| `dropReason` | string | no | — | required by `dropEnrolmentsRequestSchema` |

Unique `{ courseOfferingId: 1, studentUserId: 1 }`. Bulk enrolment accepts either
explicit student identifiers or "every active student in this section", resolved
server-side inside a transaction (`packages/contracts/src/courses.ts`).

## 6. Attendance

### 6.1 `attendance_sessions`

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `courseOfferingId` | ObjectId | yes | **unique compound** | ref `CourseOffering` |
| `date` | string | yes | **unique compound** | `YYYY-MM-DD` in the institution's timezone |
| `slot` | string | yes | **unique compound** | 1–20 characters, e.g. `P2` |
| `startTime` / `endTime` | string | no | — | `HH:mm` |
| `status` | string | yes | compound | `held` \| `cancelled` — a session property, never a student status |
| `submissionState` | string | yes | compound | `draft` \| `submitted`; a draft roster is visible to faculty only |
| `topic` | string | no | — | max 200 |
| `counts` | object | yes | — | **embedded derived counts**: `total`, `present`, `absent`, `late`, `excused`, `unmarked` |
| `markedBy` | ObjectId | no | — | ref `User` |
| `submittedAt` | Date | no | — | |
| `cancelledAt` / `cancelledBy` / `cancellationReason` | mixed | no | — | reason required by `cancelAttendanceSessionRequestSchema` |
| `lockedAt` | Date | no | — | set when the correction window lapses or an administrator locks the session |
| `version` | number | yes | — | optimistic concurrency |

Unique `{ courseOfferingId: 1, date: 1, slot: 1 }`. Because `slot` is part of the
key, a class can legitimately hold several sessions on one day — period 2 and a
make-up period 6 — without weakening the constraint.
Other indexes: `{ courseOfferingId: 1, date: -1 }`, `{ courseOfferingId: 1, submissionState: 1 }`.

`counts` is a derived summary, not a source of truth. It is recomputed from
`attendance_records` and may be briefly stale; see
[domain-model.md](domain-model.md) for why it is embedded anyway.

### 6.2 `attendance_records`

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `sessionId` | ObjectId | yes | **unique compound** | ref `AttendanceSession` |
| `studentUserId` | ObjectId | yes | **unique compound** | ref `User` |
| `courseOfferingId` | ObjectId | yes | compound | denormalised so a subject summary is one indexed range scan, not a join through sessions |
| `status` | string | yes | compound | `present` \| `absent` \| `late` \| `excused` |
| `countsAsAttended` | boolean | yes | — | the policy decision recorded at write time, so a later policy change is visible rather than retroactive |
| `markedAt` | Date | yes | — | |
| `markedBy` | ObjectId | no | — | ref `User` |
| `correctedAt` / `correctedBy` / `correctionReason` | mixed | no | — | |
| `version` | number | yes | — | optimistic concurrency |

Unique `{ sessionId: 1, studentUserId: 1 }` — one mark per student per session.
Other indexes: `{ studentUserId: 1, courseOfferingId: 1 }` for the student summary
and history; `{ courseOfferingId: 1, studentUserId: 1 }` for the course report.

The percentage a student sees is **never** read from a stored field. It is computed
from these records by `packages/domain/src/attendance.ts` on every read, which is why
a policy change cannot leave a stale figure behind.

## 7. Internal assessment

### 7.1 `assessment_definitions`

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `courseOfferingId` | ObjectId | yes | **unique compound** | ref `CourseOffering` |
| `componentKey` | string | no | — | matches an `AssessmentScheme` component key, e.g. `ct1`, `assignments` |
| `type` | string | yes | **unique compound** | `ct1` \| `ct2` \| `assignment` |
| `sequence` | number | yes | **unique compound** | 1–50 |
| `title` | string | yes | — | 2–140 |
| `maxMarks` | number | yes | — | positive, ≤ 1000 |
| `weightagePercent` | number | no | — | 0–100, nullable; defaults to the matching scheme component |
| `assessmentDate` | string | no | — | `YYYY-MM-DD` |
| `state` | string | yes | compound | `draft` \| `published` \| `archived` |
| `instructions` | string | no | — | max 2000 |
| `publishedAt` / `publishedBy` | mixed | no | — | |
| `createdBy` | ObjectId | no | — | |
| `version` | number | yes | — | rejects a save whose grid was edited against a stale definition |

Unique `{ courseOfferingId: 1, type: 1, sequence: 1 }`.
Other indexes: `{ courseOfferingId: 1, state: 1 }`,
`{ courseOfferingId: 1, assessmentDate: -1 }`.

### 7.2 `assessment_results`

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `assessmentId` | ObjectId | yes | **unique compound** | ref `AssessmentDefinition` |
| `studentUserId` | ObjectId | yes | **unique compound** | ref `User` |
| `courseOfferingId` | ObjectId | yes | compound | denormalised for the student's per-offering view |
| `status` | string | yes | compound | `graded` \| `absent` \| `not_submitted` \| `not_graded` |
| `marks` | number | no | — | **non-null if and only if `status === "graded"`** |
| `maxMarks` | number | yes | — | snapshot of the definition's maximum at grading time, so a later definition edit cannot silently reinterpret a published mark |
| `countsTowardsTotal` | boolean | yes | — | |
| `gradedAt` / `gradedBy` | mixed | no | — | |
| `publishedAt` | Date | no | — | set at publication; students read only rows for a published definition |
| `revisionCount` | number | yes | — | default 0 |
| `lastCorrectionReason` | string | no | — | |
| `version` | number | yes | — | optimistic concurrency |

Unique `{ assessmentId: 1, studentUserId: 1 }` — one outcome per student per
assessment.
Other indexes: `{ studentUserId: 1, publishedAt: -1 }` for the student's recent
results; `{ assessmentId: 1, status: 1 }` for the marks-grid completion summary.

`status` and `marks` are enforced together by a `superRefine` on
`assessmentResultDtoSchema` and on `markEntrySchema`, and again by
`validateMark` in the domain layer — see section 9.

### 7.3 `assessment_result_revisions` — append-only

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `resultId` | ObjectId | yes | compound | ref `AssessmentResult` |
| `assessmentId` | ObjectId | yes | compound | |
| `studentUserId` | ObjectId | yes | compound | |
| `previousStatus` / `previousMarks` | mixed | no | — | null for the first correction |
| `newStatus` / `newMarks` | mixed | yes | — | |
| `reason` | string | yes | — | mandatory |
| `changedBy` | ObjectId | no | — | ref `User` |
| `changedAt` | Date | yes | compound | |
| `wasPublished` | boolean | yes | — | whether the value was already visible to the student |

There is no update or delete path. The collection exists in addition to the audit
log because correction history must survive independently of a log that has its own
retention (`packages/contracts/src/assessments.ts`).

## 8. Communication, corrections, audit, operations

### 8.1 `announcements`

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `title` | string | yes | — | 4–180 |
| `body` | string | yes | text | 10–20000 |
| `audience` | string | yes | compound | `institution` \| `students` \| `faculty` \| `administrators` |
| `scopeType` | string | yes | compound | `none` \| `department` \| `programme` \| `batch` \| `section` \| `course_offering` |
| `scopeId` | ObjectId | no | compound | required when `scopeType !== "none"`, refused when `"none"` |
| `priority` | string | yes | compound | `normal` \| `important` \| `urgent` |
| `state` | string | yes | compound | `draft` \| `published` \| `archived` |
| `pinned` | boolean | yes | compound | default false; pinned first in lists |
| `publishedAt` / `expiresAt` | Date | no | compound | |
| `createdBy` / `publishedBy` | ObjectId | no | — | |
| `attachmentUrl` | string | no | — | max 2048, URL |

Targeting is two-dimensional on purpose: `audience` answers *who*, `scopeType` +
`scopeId` answer *where*. "All students in B.Tech CSE 2023" needs both. Keeping them
separate avoids an ever-growing enumeration of combined values and lets the query
use one index per dimension.

### 8.2 `announcement_reads`

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `announcementId` | ObjectId | yes | unique compound | |
| `userId` | ObjectId | yes | unique compound | |
| `readAt` | Date | yes | — | |

Unique `{ announcementId: 1, userId: 1 }`.

### 8.3 `notifications`

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `userId` | ObjectId | yes | compound | recipient |
| `type` | string | yes | compound | `assessment_published` \| `assessment_corrected` \| `attendance_shortage` \| `attendance_corrected` \| `announcement` \| `correction_update` \| `administrative` |
| `priority` | string | yes | — | `low` \| `normal` \| `high` |
| `title` | string | yes | — | ≤ 180 |
| `body` | string | yes | — | ≤ 2000 |
| `link` | string | no | — | app-relative route, validated as such |
| `read` | boolean | yes | compound | default false |
| `readAt` | Date | no | — | |
| `refType` | string | no | — | ≤ 64, for deep linking |
| `refId` | ObjectId | no | — | |
| `dedupeKey` | string | no | compound | ≤ 200; the same key is not delivered twice inside a window |

Indexes: `{ userId: 1, read: 1, createdAt: -1 }` for the inbox and the unread count;
`{ userId: 1, createdAt: -1 }` for the full list; `{ dedupeKey: 1, userId: 1 }`;
a TTL index on `createdAt` or `readAt` bounded by
`retention.notificationRetentionDays` (default 180).

Notifications are durable MongoDB records, not ephemeral Redis entries: a student must
still see "your CT-1 marks were published" a week later, after any cache has been
evicted. Redis is used only to memoise the unread count.

### 8.4 `correction_requests`

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `resourceType` | string | yes | compound | `attendance_record` \| `assessment_result` |
| `resourceId` | ObjectId | yes | compound | |
| `context` | object | yes | — | denormalised labels so a reviewer need not open the record |
| `proposedValue.status` | string | yes | — | ≤ 40 |
| `proposedValue.marks` | number | no | — | null when the proposed status carries no mark |
| `reason` | string | yes | — | 3–500 |
| `status` | string | yes | compound | `pending` \| `approved` \| `rejected` \| `withdrawn` |
| `requestedBy` / `requestedAt` | mixed | yes | compound | |
| `reviewedBy` / `reviewedAt` / `reviewNote` | mixed | no | — | |
| `appliedAt` | Date | no | — | set when an approval was written to the record |

`proposedValue` is a small typed payload rather than free text, so an approval can be
applied mechanically without re-interpretation and a reviewer can see exactly what
would change. Indexes: `{ status: 1, requestedAt: 1 }`,
`{ resourceType: 1, resourceId: 1 }`, `{ requestedBy: 1, requestedAt: -1 }`.

### 8.5 `audit_logs` — append-only

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `action` | string | yes | compound | one of `AUDIT_ACTIONS` (54 values, verified) |
| `actorUserId` | ObjectId | no | compound | null for a failed sign-in against an unknown address |
| `actorRole` | string | no | — | preserved even if the account is later changed |
| `resourceType` | string | yes | compound | |
| `resourceId` | ObjectId | no | compound | |
| `resourceLabel` | string | no | text | human-readable, for search |
| `changes` | object[] | yes | — | `{ field, before, after }`; free text truncated to 500 characters and arrays to 20 entries by `truncateForAudit` |
| `reason` | string | no | text | |
| `requestId` | string | no | compound | correlates with the `x-request-id` header |
| `ipAddress` / `userAgent` | string | no | — | |
| `at` | Date | yes | compound | |

Indexes: `{ at: -1 }`; `{ resourceType: 1, resourceId: 1, at: -1 }`;
`{ actorUserId: 1, at: -1 }`; `{ action: 1, at: -1 }`; `{ requestId: 1 }`;
a text index over `resourceLabel` and `reason`.

Credential-like values never reach this collection: services pass an explicit
allow-listed snapshot to the audit writer, and the writer additionally redacts any
key whose name looks credential-like
(`packages/contracts/src/audit.ts`, `apps/api/src/infra/logger.ts`).

### 8.6 `institutional_settings` — verified, singleton

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `key` | string | yes | unique | default and immutable `"institution"` |
| `institution.name` | string | yes | — | 3–160 |
| `institution.shortName` | string | yes | — | 2–40 |
| `institution.timezone` | string | yes | — | IANA zone, default `Asia/Kolkata` |
| `institution.locale` | string | yes | — | default `en-IN` |
| `institution.academicCalendarStartMonth` | number | yes | — | 1–12, default 7 |
| `institution.contactEmail` | string | no | — | ≤ 254 |
| `security.idleTimeoutMinutes` | number | yes | — | 5–1440, default 60 |
| `security.absoluteTimeoutHours` | number | yes | — | 1–720, default 12 |
| `security.rememberMeTimeoutDays` | number | yes | — | 1–90, default 14 |
| `security.maxFailedLoginAttempts` | number | yes | — | 3–50, default 8 |
| `security.lockoutMinutes` | number | yes | — | 1–1440, default 15 |
| `security.rotateSessionOnPrivilegeChange` | boolean | yes | — | default true |
| `retention.auditLogRetentionDays` | number | yes | — | 0–3650, default 1825; 0 disables purge |
| `retention.jobRetentionDays` | number | yes | — | 1–365, default 30 |
| `retention.notificationRetentionDays` | number | yes | — | 7–730, default 180 |
| `retention.idempotencyRetentionHours` | number | yes | — | 1–168, default 24 |
| `permissions.student` / `.faculty` / `.admin` | string[] | yes | — | institutional role bundles; defaults seeded from the shared catalogue |
| `attendanceShortageMessage` | string | yes | — | ≤ 500 |
| `revision` | number | yes | — | bumped on every update so a client can detect a concurrent settings change |
| `createdBy` / `updatedBy` | ObjectId | no | — | |

Modelled as one document rather than a key/value collection because the settings are
read together on almost every request and validated as a unit.

### 8.7 `attendance_policies` — verified

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `name` | string | yes | — | ≤ 120 |
| `scope` | string | yes | **unique compound** | `institution` \| `programme` \| `course_offering`, default `institution` |
| `scopeRefId` | ObjectId | no | **unique compound** | null for institution scope; required otherwise |
| `policy.minimumAttendancePercentage` | number | yes | — | 0–100, default 75 |
| `policy.lateCountsAsPresent` | boolean | yes | — | default true |
| `policy.excusedExcludedFromConducted` | boolean | yes | — | default true |
| `policy.correctionWindowHours` | number | yes | — | 0–720, default 72 |
| `policy.lockAfterCorrectionWindow` | boolean | yes | — | default true |
| `policy.draftSessionsAffectStudents` | boolean | yes | — | **enum `[false]`** — not a knob |
| `policy.notifyOnShortage` | boolean | yes | — | default true |
| `policy.shortageWarningMarginPercent` | number | yes | — | 0–25, default 5 |
| archive fields | mixed | — | `status` | `status_scope` index |
| actor fields | mixed | — | — | |

Indexes: unique `{ scope: 1, scopeRefId: 1 }` named `uniq_scope_ref` — exactly one
policy per scope, because a duplicate row would make the resolved requirement depend
on document order — and `{ status: 1, scope: 1 }`.

### 8.8 `assessment_schemes` — verified

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `name` | string | yes | — | ≤ 120 |
| `scope` | string | yes | **unique compound** | as above |
| `scopeRefId` | ObjectId | no | **unique compound** | |
| `scheme.components[]` | object[] | yes | — | at least one; see below |
| `scheme.components[].key` | string | yes | — | `^[a-z0-9_]+$`, ≤ 40, unique within the scheme |
| `scheme.components[].type` | string | yes | — | `ct1` \| `ct2` \| `assignment` |
| `scheme.components[].label` | string | yes | — | ≤ 60 |
| `scheme.components[].weightagePercent` | number | yes | — | 0–100; the sum across components must not exceed 100 |
| `scheme.components[].defaultMaxMarks` | number | yes | — | 0.01–1000 |
| `scheme.components[].requiredCount` | number | yes | — | 1–50, default 1 |
| `scheme.components[].bestOfCount` | number | no | — | 1–50, must be ≤ `requiredCount` |
| `scheme.components[].missingTreatment` | string | yes | — | `zero` \| `exclude`, default `zero` |
| `scheme.components[].requireComplete` | boolean | yes | — | default false |
| `scheme.rounding` | string | yes | — | `none` \| `half_up` \| `floor`, default `half_up` |
| `scheme.roundingPrecision` | number | yes | — | 0–2, default 2 |
| `scheme.requireAllComponentsPublished` | boolean | yes | — | default false |
| archive fields | mixed | — | `status` | |
| actor fields | mixed | — | — | |

Stored as an embedded subdocument so editing a scheme produces a new version rather
than retroactively changing totals that have already been published.

### 8.9 `import_batches` — design intent

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `kind` | string | yes | compound | `students` \| `faculty` \| `enrolments` \| `faculty_assignments` |
| `fileName` | string | yes | — | |
| `fileSizeBytes` | number | yes | — | capped at 8 MiB by `IMPORT_UPLOAD_LIMIT_BYTES` |
| `status` | string | yes | compound | `previewed` \| `committing` \| `completed` \| `failed` \| `expired` |
| `totalRows` / `validRows` / `errorRows` / `duplicateRows` | number | yes | — | |
| `detectedColumns` / `missingColumns` / `unknownColumns` | string[] | yes | — | so the operator can confirm column mapping |
| `errors` | object[] | yes | — | `{ row, column, code, message, value }`, bounded to 20 000 rows |
| `sample` | object[] | yes | — | first few valid rows, for a confidence check |
| `rows` | object[] | yes | — | the staged parse result; the commit re-validates against current data rather than trusting a client payload |
| `jobId` | ObjectId | no | — | set when the commit is handed to the worker |
| `createdBy` / `createdAt` / `expiresAt` / `committedAt` | mixed | — | compound | previews expire |
| `generatedCredentials` | object[] | no | — | returned exactly once, immediately after a commit that created accounts |

Indexes: `{ kind: 1, createdAt: -1 }`, `{ status: 1, createdAt: -1 }`,
`{ expiresAt: 1 }` (TTL).

### 8.10 `jobs` — design intent

| Field | Type | Required | Indexed | Notes |
| --- | --- | --- | --- | --- |
| `type` | string | yes | compound | `csv_import` \| `report_generation` \| `bulk_notification` \| `attendance_shortage_scan` \| `cache_reconciliation` \| `data_export` \| `maintenance` |
| `status` | string | yes | compound | `queued` \| `running` \| `succeeded` \| `failed` \| `cancelled` |
| `priority` | number | yes | compound | 0–100 |
| `progress` | number | yes | — | 0–100, updated as the processor advances |
| `attempts` / `maxAttempts` | number | yes | — | bounded retries |
| `runAt` | Date | yes | compound | exponential backoff target; the claim filter uses it |
| `startedAt` / `finishedAt` | Date | no | — | |
| `lastError` / `failureCode` | mixed | no | — | already redacted of credentials and connection strings |
| `createdBy` / `requestId` | mixed | no | — | correlates the job with the request that enqueued it |
| `payloadSummary` | object | yes | — | small, non-sensitive; **never the raw payload** |
| `resultSummary` | object | no | — | |
| `lockedBy` | string | no | compound | worker instance id holding the lease |
| `leaseExpiresAt` | Date | no | compound | an expired lease returns the job to the pool |
| `naturalKey` | string | no | unique partial | idempotency: job `_id` plus a natural key |

Indexes: `{ status: 1, runAt: 1 }` for the claim query;
`{ status: 1, leaseExpiresAt: 1 }` for lease recovery;
`{ type: 1, status: 1, createdAt: -1 }` for the admin list;
unique partial `{ naturalKey: 1 }` where `naturalKey` exists.

The job record is claimed atomically with `findOneAndUpdate`, which is why jobs
survive a Redis eviction; see
[adr/0007-background-job-execution.md](../adr/0007-background-job-execution.md).

## 9. Validation rules

Validation is layered, and the layers are not redundant — each catches a class of
error the others cannot.

| Layer | Where | What it enforces |
| --- | --- | --- |
| Transport | `validate.ts` + the Zod schemas in `packages/contracts` | Shape, type, length, range, enum membership, cross-field refinements. The parsed value lives on `req.validated`; a handler that reads `req.body` is reading unvalidated input. |
| Domain | `packages/domain/src/assessment.ts` `validateMark` | A mark is required **exactly** when `status === "graded"`; a mark cannot be negative; a mark cannot exceed `maxMarks`; a non-graded status cannot carry a mark. Called from the request validator *and* from the persistence layer, because a single mark above the maximum would silently inflate a total. |
| Schema | Mongoose `strict: 'throw'`, `runValidators: true`, enum declarations, `min`/`max`, `maxlength` | Field constraints hold even for a write that bypassed the service layer, including scripts and migrations. |
| Database | Unique indexes | The final protection against duplicates; the only layer that is safe under concurrency. |
| Foreign keys | Service-level referential checks | There are no database foreign keys in MongoDB. A service must verify that a referenced department, programme, section or offering exists, and archive rather than delete so an existing reference is never orphaned. |

Cross-field refinements that exist in the contracts and must be mirrored in any
model:

| Rule | Where declared |
| --- | --- |
| `startDate < endDate` | `createAcademicYearRequestSchema`, `createAcademicTermRequestSchema` |
| `headFacultyId`, `advisorFacultyId`, `scopeRefId` nullable only where documented | `settings.ts`, `academic.ts` |
| A scope other than `institution` requires `scopeRefId`, and `institution` must not have one | `attendancePolicyRecordSchema` |
| `bestOfCount <= requiredCount` | `assessmentComponentSchema` |
| Component weightages sum to ≤ 100 % | `assessmentSchemeSchema` |
| Component keys are unique within a scheme | `assessmentSchemeSchema` |
| `scopeType !== "none"` requires `scopeId`, and `"none"` forbids it | `createAnnouncementRequestSchema` |
| A graded mark is present; a non-graded mark is absent | `markEntrySchema`, `assessmentResultDtoSchema`, `validateMark` |
| `marks <= outOf` | `assessmentResultDtoSchema`, `validateMark` |
| A permission cannot be both granted and revoked | `permissionOverridesSchema` |
| A status change away from `active` requires a reason | `updateAccountStatusRequestSchema` |
| At most one instructor per role on an offering | `createCourseOfferingRequestSchema` |
| MIME type and size bounds on uploads | `multer` configuration, `UNSUPPORTED_MEDIA_TYPE`, `PAYLOAD_TOO_LARGE` |
