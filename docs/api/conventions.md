# API Conventions

**Status: verified** against `packages/contracts/src/common/api.ts`,
`packages/contracts/src/common/primitives.ts`,
`packages/contracts/src/common/dto.ts`, `apps/api/src/infra/http/respond.ts`,
`apps/api/src/infra/http/error-handler.ts`, `apps/api/src/infra/http/validate.ts`,
`apps/api/src/infra/http/idempotency.ts`, `apps/api/src/infra/http/request-context.ts`
and `apps/api/src/config/env.ts`. The endpoint paths these conventions apply to are
**design intent** — see [endpoints.md](endpoints.md).

## 1. Base path and versioning

| Concern | Decision |
| --- | --- |
| Base path | `/api/v1`, from `API_BASE_PATH` (validated as an absolute path matching `^/[a-z0-9/_-]*$`) |
| Versioning scheme | **Path-based major version.** `/api/v1` is the only version. |
| What a version covers | The request and response shapes, the error codes, and the permission strings |
| What is not versioned | The base path of the health and metrics routes (`/health`, `/health/ready`, `/metrics`), which are infrastructure rather than product surface |
| Current version | `v1`, the initial release |

Path-based versioning is chosen over a header or a media type because it is visible in a
log line, in a browser's network panel and in a proxy rule. A header-based version is
invisible in exactly the places an operator needs to see it.

### 1.1 Compatibility rules within a version

| Change | Compatible? |
| --- | --- |
| Adding an optional request field | Yes |
| Adding a response field | Yes, provided clients ignore unknown fields. The success envelope allows it. |
| Adding an enum value | **Only if clients tolerate unknown values.** Every enum is exported as a plain tuple as well as a Zod schema so clients can render a new value gracefully. Adding a value to an *input* enum is compatible; adding one to an *output* enum is compatible only for a tolerant client. |
| Adding a new error code | Yes. `API_ERROR_CODES` documents that adding a code is compatible. |
| **Renaming or removing an error code** | **Breaking.** Must go through a version. |
| Removing a response field | Breaking |
| Making an optional request field required | Breaking |
| Tightening a validation rule (a shorter max length, a narrower range) | Breaking in practice, even though the shape is unchanged |
| Changing an HTTP status for an existing code | Breaking |
| Adding a new endpoint | Yes |
| Removing an endpoint | Breaking |
| Changing a path | Breaking |
| Changing the success or error envelope shape | Breaking |

### 1.2 Deprecation policy

When a breaking change is unavoidable:

1. **Announce in the changelog** with the endpoint, the reason and the replacement.
2. **Serve both behaviours for at least one full academic term.** An academic system has
   a hard calendar: a breaking change during a term breaks a registrar mid-workflow.
   Never deprecate anything in the two weeks before or during an examination or
   publication window.
3. **Send `Deprecation` and `Sunset` headers** (RFC 8594 / RFC 9745) on the deprecated
   route, with `Link: <successor>; rel="successor-version"`.
4. **Log deprecated usage with the caller's `requestId`**, so it is possible to see who
   is still calling it before switching it off.
5. **Never silently change behaviour.** A deprecated endpoint that starts behaving
   differently without a version change is worse than one that is removed.
6. **Remove the old behaviour only after the announced sunset date**, and only once
   deprecated-usage logging shows no traffic.

There is no runtime negotiation, no content-type versioning and no feature-flag
per-version behaviour. One base path, one behaviour, deprecation by announcement.

## 2. The success envelope

```
{ "data": <payload>, "meta": { ... } }
```

| Form | Shape |
| --- | --- |
| Single resource | `{ "data": { … } }` |
| Single resource with metadata | `{ "data": { … }, "meta": { "cached": true, "degraded": false } }` |
| Collection | `{ "data": [ … ], "meta": { "pagination": { … } } }` |
| No content | `204` with an empty body — no envelope |
| Created | `201` with `{ "data": { … } }` |

Rules, verified in `apps/api/src/infra/http/respond.ts`:

- **`meta` is optional and is omitted entirely when empty**, so a client can distinguish
  "no metadata" from "metadata present but empty".
- **`Cache-Control: no-store` is the default** for every response. It is overridden only
  deliberately. An authenticated academic response must never be stored by a shared
  cache.
- **A handler never writes a raw document.** Every payload passes through a
  module-specific serialiser that maps the document onto the shared DTO shape, which
  keeps internal field names, Mongoose internals and any field added later for internal
  use out of the public API.
- **Pagination always lives at `meta.pagination`**, never at the top level and never
  alongside `data`. `paginatedMetaSchema` is a `catchall` object, so additional
  metadata (a `cached` flag, a `degraded` flag) can sit next to `pagination` without
  changing the contract.

## 3. The error envelope

```
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Some values in the request are not valid",
    "issues": [ { "path": "email", "code": "invalid_format", "message": "…" } ],
    "requestId": "0f9c…",
    "details": { "retryAfterSeconds": 42 }
  }
}
```

| Field | Required | Notes |
| --- | --- | --- |
| `code` | yes | One of the 26 `API_ERROR_CODES`. Part of the public contract. |
| `message` | yes | Human-readable and safe to show. Written for the caller, not for a log. |
| `issues` | no | Field-level problems; only meaningful for `VALIDATION_FAILED`. `path` uses dotted or bracketed syntax matching the request body, so a form control can be highlighted. |
| `requestId` | no | The correlation id, also in the `x-request-id` response header. |
| `details` | no | Machine-readable extras, for example `{ retryAfterSeconds: 42 }`. |

Rules:

- **Exactly one of the two envelopes is returned.** A handler cannot return a partial
  success; a partial bulk operation reports the failures inside `data` (as
  `saveAssessmentResultsResponseSchema.rejected` and
  `enrolmentMutationResultSchema.skipped` do) rather than mixing envelopes.
- **`code` is the branching key.** A client branches on the code, never on the message.
  `SESSION_EXPIRED` means re-authenticate, `VALIDATION_FAILED` means highlight fields,
  `PERMISSION_DENIED` means explain the missing capability.
- **Stack traces are never returned.** Only an `AppError` describes itself; anything else
  is reduced to `INTERNAL_ERROR` with a correlation id, and the detail goes to the log.
- **Database errors are translated, not forwarded.** A duplicate-key violation becomes
  `DUPLICATE_RECORD` with the colliding field path and **without** the index or
  collection name; a Mongoose `ValidationError` becomes `VALIDATION_FAILED` with field
  issues; a `CastError` from a malformed path parameter becomes `VALIDATION_FAILED`
  rather than a 500.
- **A 401 clears the stale cookies.** `SESSION_EXPIRED` and `SESSION_INVALID` also clear
  `ams_sid` and `ams_csrf`, so the browser stops presenting a credential the server has
  already rejected.
- **`Retry-After` accompanies a 429 and a 409 from idempotency**, both as a header and in
  `details.retryAfterSeconds`.

### 3.1 Error code table

All 26 codes with their default HTTP status. A service may override the status for a
specific case — `scopeDenied()` returns 403 explicitly — but the default is the
catalogue value.

| Code | Status | Meaning and typical cause |
| --- | --- | --- |
| `VALIDATION_FAILED` | 422 | The request failed schema validation, or a malformed body/identifier was supplied. Inspect `issues`. |
| `UNAUTHENTICATED` | 401 | No session cookie, or no session record. |
| `SESSION_EXPIRED` | 401 | The idle or absolute window passed. Cookies are cleared. |
| `SESSION_INVALID` | 401 | The record exists but failed validation — a `tokenVersion` mismatch, or a corrupt record. Cookies are cleared. |
| `PERMISSION_DENIED` | 403 | Layer 1 failed: the account does not hold the required permission. |
| `SCOPE_DENIED` | 403 | Layer 2 failed: the account holds the permission but not for this record. The message is deliberately vague. |
| `ACCOUNT_SUSPENDED` | 403 | An administrator suspended the account. |
| `ACCOUNT_LOCKED` | 423 | Too many failed sign-ins; `lockedUntil` is in the future. |
| `ACCOUNT_NOT_ACTIVE` | 403 | The account is `invited` — it exists but no password has been set. |
| `INVALID_CREDENTIALS` | 401 | Sign-in failed. Does not distinguish a missing account from a wrong password. |
| `PASSWORD_CHANGE_REQUIRED` | 403 | `mustChangePassword` is true; only the password-change and sign-out routes are reachable. |
| `RATE_LIMITED` | 429 | The throttle fired. `Retry-After` and `details.retryAfterSeconds` are set. |
| `NOT_FOUND` | 404 | The record does not exist, or the caller may not know that it does. |
| `CONFLICT` | 409 | Optimistic-concurrency `expectedVersion` mismatch, or an identical idempotent request is still in progress. |
| `DUPLICATE_RECORD` | 409 | A unique index rejected the write. `issues` names the field. |
| `REFERENTIAL_INTEGRITY` | 409 | A referenced record is missing or is not usable in this state. |
| `ACADEMIC_RULE_VIOLATION` | 422 | A domain rule refused the operation, for example a mark above the maximum or a percentage rule. |
| `RECORD_LOCKED` | 423 | The correction window has lapsed, so the record requires an approved correction request. |
| `ASSESSMENT_NOT_PUBLISHED` | 404 | A student-facing read reached an assessment that is not published. Deliberately 404 rather than 403: the caller must not learn that an unpublished assessment exists. |
| `INVALID_STATE_TRANSITION` | 409 | For example publishing a definition that is already published, or editing a published one. |
| `IDEMPOTENCY_KEY_REUSED` | 409 | The same `idempotency-key` was sent with a different request fingerprint. |
| `PAYLOAD_TOO_LARGE` | 413 | Above `REQUEST_BODY_LIMIT_BYTES` (1 MiB) or `IMPORT_UPLOAD_LIMIT_BYTES` (8 MiB). |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | The body is not JSON or the expected multipart type; also used for an unsupported charset or encoding. |
| `DEPENDENCY_UNAVAILABLE` | 503 | A dependency the request genuinely cannot proceed without is down. **Redis down on an authenticated route.** |
| `SERVICE_DEGRADED` | 503 | The request exceeded `REQUEST_TIMEOUT_MS`, or a degraded mode refused it. |
| `INTERNAL_ERROR` | 500 | An unexpected failure. The response carries only a correlation id. |

## 4. Pagination, filtering, sorting and search

### 4.1 Pagination

| Parameter | Type | Default | Bounds |
| --- | --- | --- | --- |
| `page` | integer | 1 | ≥ 1 |
| `pageSize` | integer | 25 | 1 – 200 |

`MAX_PAGE_SIZE` is 200 and `DEFAULT_PAGE_SIZE` is 25. The bound is not decorative: an
unbounded page size turns any list endpoint into a table scan.

Response metadata, from `buildPaginationMeta`:

```json
{
  "meta": {
    "pagination": {
      "page": 2,
      "pageSize": 25,
      "total": 130,
      "totalPages": 6,
      "hasNextPage": true,
      "hasPreviousPage": true
    }
  }
}
```

- **The scheme is offset-based, not cursor-based.** The requirement is "page 4 of 12"
  in an administrator table, which a cursor cannot express. The cost is that a record
  inserted while a user is paging can shift a row between pages; for an academic
  administration screen that is acceptable, and the alternative (a cursor) cannot
  support a jump to a numbered page.
- **`totalPages` is at least 1 for an empty collection**, so the UI renders "page 1 of 1"
  rather than an undefined range.
- **`total` is a real count**, not an estimate. It costs a second query; a paginated
  administrator screen without a total is not usable.

### 4.2 Sorting

| Parameter | Type | Default |
| --- | --- | --- |
| `sortBy` | string | per endpoint (see [endpoints.md](endpoints.md)) |
| `sortDir` | `asc` \| `desc` | `desc` |

**`sortBy` is always validated against a per-endpoint allow-list**, using
`sortFieldSchema` so the accepted values are a Zod enum. A free-form sort key is a
denial-of-service vector: an unindexed sort forces an in-memory sort of the whole
collection, and an attacker can request it repeatedly.

Examples of allow-lists that exist in the contracts:

| Endpoint family | Allow-list |
| --- | --- |
| Courses | `createdAt`, `updatedAt`, `code`, `title`, `credits` |
| Course offerings | `createdAt`, `updatedAt` |
| Attendance sessions | `date`, `createdAt`, `updatedAt` |
| Attendance history | `date`, `createdAt` |
| Assessments | `assessmentDate`, `createdAt`, `updatedAt`, `title`, `sequence` |
| Students | `createdAt`, `updatedAt`, `fullName`, `enrollmentNumber`, `admissionYear` |
| Faculty | `createdAt`, `updatedAt`, `fullName`, `employeeCode`, `designation` |
| Announcements | `publishedAt`, `createdAt`, `priority` |
| Notifications | `createdAt`, `priority` |
| Correction requests | `requestedAt`, `reviewedAt`, `status` |
| Jobs | `createdAt`, `runAt`, `updatedAt`, `priority` |
| Audit logs | `at` only |

### 4.3 Filtering

Filters are declared per endpoint as additional query fields layered onto
`listQuerySchema`, and each is a typed Zod field — never a free-form filter expression.
Examples: `departmentId`, `programmeId`, `batchId`, `sectionId`, `termId`,
`courseOfferingId`, `status`, `state`, `academicYearId`, `facultyUserId`, `from`, `to`.

Two conventions:

- **Boolean filters are coerced from `"true"`/`"false"`** with `z.coerce.boolean()`, and
  each has an explicit default documented in the contract. Examples: `mine`,
  `activeOnly` (default true), `pendingOnly`, `belowThresholdOnly`, `unreadOnly`,
  `includeExpired` (default false), `includeCancelled` (default true),
  `includeDropped` (default false).
- **A `from`/`to` pair is inclusive at both ends** and is expressed as calendar days
  (`YYYY-MM-DD`) interpreted in the institution's timezone, not as instants. A report
  for 8 January means the institution's 8 January.

### 4.4 Search

| Parameter | Type | Bounds |
| --- | --- | --- |
| `search` | string | 1 – 120 characters |

- Search is normalised before it reaches a text index:
  `normaliseSearchTerm` trims, collapses runs of whitespace and truncates to 120
  characters.
- Only endpoints backed by a MongoDB text index accept `search` (`users`, `courses`,
  `announcements`, `audit_logs`). An endpoint without a text index does not expose the
  parameter, because a regex scan over a large collection is the same denial-of-service
  vector as an unindexed sort.
- Search does not span collections. Finding a student by name in the enrolment list is a
  `users` text search followed by an `enrolments` lookup, not a join.

### 4.5 Query parsing details

Express's query parser turns `?status=a&status=b` into an array. `normaliseQueryValue`
in `apps/api/src/infra/http/validate.ts` unwraps a **single-element** array and leaves a
multi-element array alone, so it fails validation. That is correct behaviour: the caller
sent something the endpoint does not accept, and silently taking the first value would
hide a client bug.

## 5. Request validation

Every handler reads its input from `req.validated`, which is populated **only** by a Zod
schema. A handler that reads `req.body` directly is reading unvalidated user input, and
the type system does not help it do so.

| Source | Middleware |
| --- | --- |
| Body | `validateBody(schema)` |
| Query | `validateQuery(schema)` |
| Path params | `validateParams(schema)` |

On failure the middleware raises `VALIDATION_FAILED` with the issues mapped to
dotted paths. `_root` is used for an issue that has no field path.

Typed accessors (`bodyOf`, `queryOf`, `paramsOf`) **throw** if a route forgot its
validator, so a missing validator is a startup-visible defect rather than a route that
silently accepts anything.

`strict` mode — rejecting unknown keys rather than stripping them — is available per
route for endpoints where a typo would be silently ignored and the caller would believe
their change was applied. It is not the default, because unknown-key rejection produces
worse client errors for optional metadata. Mass assignment is contained by construction
rather than by strictness: the parsed object contains exactly the fields the schema
declares, so an extra `{"role":"admin"}` in the body simply does not exist in the object
the service receives.

## 6. Idempotency

Verified in `apps/api/src/infra/http/idempotency.ts`.

| Header | Value | Applicability |
| --- | --- | --- |
| `idempotency-key` | A client-generated value, 8–200 characters | Mutations that must not be applied twice: attendance submission, marks entry, publication, enrolment |

Semantics:

1. **The client generates one key per logical operation** and reuses it on retry. It is
   not per HTTP request; a new key for a retry would defeat the purpose.
2. **The record is claimed with `SET NX` before the handler runs.** Two concurrent
   retries cannot both execute; the loser receives `409 CONFLICT` with
   `retryAfterSeconds: 2` and a `Retry-After` header.
3. **A replay returns the recorded response verbatim** with
   `Idempotency-Replayed: true`. The work is not repeated.
4. **A reused key with a different request is rejected** with
   `IDEMPOTENCY_KEY_REUSED`. The fingerprint is the method, path, query, body length and
   an FNV-1a hash of the body — adequate for detecting an accidental mismatch, and
   explicitly not a security primitive.
5. **Only outcomes below 500 are replayable.** A 5xx deletes the record so the client's
   retry actually re-attempts rather than being handed a cached failure.
6. **Records are short-lived**, bounded by `retention.idempotencyRetentionHours`
   (default 24). This is not a durable ledger and must not become one.
7. **When Redis is unavailable the request proceeds without replay protection.** That is
   the right call: the database's own unique constraints (one attendance record per
   student per session, one result per student per assessment) are the authoritative
   guard against duplicates, so losing Redis degrades the error message, not the data.
   It is logged at warn.
8. **A failure inside the middleware never blocks the request.** Idempotency is a safety
   net, not a gate; a middleware fault proceeds without protection and logs at error.

The key is namespaced by method and path as well as the client value
(`{ams:idem}:<method>:<path>:<key>`), so the same key on two different endpoints cannot
collide.

## 7. Correlation

| Mechanism | Detail |
| --- | --- |
| `x-request-id` | Echoed on every response, including errors and requests that never reach a route. |
| Client-supplied ids | Honoured when they match `/^[A-Za-z0-9._~-]{8,128}$/`, so a trace survives a reverse proxy or a browser retry. Sanitised and length-bounded first, because it is attacker-controlled input that ends up in logs. |
| Generated ids | UUID v4 when the client supplies nothing or supplies something invalid. |
| Where it appears | The response header, every log line for the request, the `error.requestId` field, and the audit entry's `requestId` field. |
| `Server-Timing` | `total;dur=<ms>`, so the client and the proxy can see total duration without distributed tracing. |
| Error bodies | Always carry `requestId`, so a user can quote the reference and an operator can find the log line. |

## 8. Content negotiation and limits

| Concern | Setting |
| --- | --- |
| Request content type | `application/json` and `application/*+json` only; multipart for uploads. `application/x-www-form-urlencoded` is **deliberately not parsed**, so there is no parser for a form post to exploit and CSRF protection does not have to account for one. |
| JSON strictness | `strict: true` — a bare string or number is rejected, closing a class of JSON-parser confusion attacks |
| Request body limit | `REQUEST_BODY_LIMIT_BYTES`, default 1 048 576 (1 MiB) |
| Upload limit | `IMPORT_UPLOAD_LIMIT_BYTES`, default 8 388 608 (8 MiB) |
| Request timeout | `REQUEST_TIMEOUT_MS`, default 30 000; a timeout returns 503 `SERVICE_DEGRADED` with the correlation id |
| Response caching | `Cache-Control: no-store` by default |
| CORS | Closed origin allow-list with `credentials: true`; `allowedHeaders` is a fixed list; `exposedHeaders` includes the correlation id and the rate-limit fields |
| Rate-limit headers | `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` (IETF draft fields), `Retry-After` on a 429, and `X-RateLimit-Degraded: per-instance` when the distributed limiter was unavailable |

## 9. Rate limiting

| Rule | Default | Identifier |
| --- | --- | --- |
| Anonymous | `RATE_LIMIT_ANONYMOUS_PER_MINUTE`, 120 | Client IP |
| Authenticated | `RATE_LIMIT_AUTHENTICATED_PER_MINUTE`, 600 | Authenticated user id, falling back to IP |
| Sign-in | `RATE_LIMIT_LOGIN_ATTEMPTS` per 15 minutes, 10 | `IP|identifier`, so a distributed attempt against one account is counted |

The algorithm is a fixed-window counter built directly on the `KeyValueStore` contract
rather than through a third-party store adapter, because owning it makes the degraded
behaviour explicit and testable. The counter key hashes the identifier with SHA-256, so
an identifier that is personal data does not appear in a Redis key.

When Redis is unavailable, limits are enforced **per instance** from the in-memory store
rather than being skipped — deliberately fail-restrictive. The weakening (N replicas
admit up to N times the traffic) is logged at warn and counted in
`ams_rate_limit_degraded_total`. If the fallback also fails, requests are refused.

Sign-in is stricter still: it requires a working session store, so when Redis is down the
request fails with 503 before any password is verified. A per-instance login throttle
would be trivially bypassed by round-robin.

## 10. Data representation

| Type | Representation | Notes |
| --- | --- | --- |
| Identifier | 24-character hexadecimal string | `objectIdSchema` rejects anything else, so a malformed path parameter is a 422 rather than a driver error |
| Instant | UTC ISO-8601 string with an offset | `instantSchema` uses `z.iso.datetime({ offset: true })` |
| Calendar date | `YYYY-MM-DD` | Interpreted in the institution's timezone, not UTC |
| Clock time | `HH:mm`, 24-hour | |
| Percentage | Number with fixed precision, or `null` | Never a pre-formatted string, so clients keep control of locale formatting. **`null` when the denominator is zero** — "no classes held yet" is not 0 %. |
| Text lengths | `shortText` 1–80, `name` 1–120, `mediumText` 1–300, `longText` 1–5000, `reason` 3–500 | Trimming is applied by the schema, so a leading space cannot create a "different" value |
| Email | Lowercased, trimmed, max 254 | Normalised at the schema so two spellings cannot create two accounts |
| Empty result | `null` for a scalar, `[]` for a collection | A collection is never `null` |
| Money | **Not represented.** No route in this product handles money. | Fees, payroll and admissions are out of scope; see [scope.md](../product/scope.md) |

**Dates are never `Date` objects on the wire.** A `Date` has no JSON representation —
`JSON.stringify` silently converts it to a string, so the declared type and the wire type
disagree and every consumer that trusts the type is wrong. `toIso`, `toCalendarDate`
and `requireIso` in `apps/api/src/infra/serialisation.ts` perform the conversion
explicitly, so the schema, the TypeScript type and the bytes on the wire all agree.

## 11. Idempotent verbs and safety

| Method | Safe? | Idempotent? | Used for |
| --- | --- | --- | --- |
| `GET` | yes | yes | Reads; never a mutation |
| `POST` | no | **no, unless `idempotency-key` is supplied** | Creation, submission, publication, review, import commit |
| `PUT` | no | yes | Full replacement of a scoped configuration row (attendance policy, assessment scheme, account permissions, role permissions) and of a roster's records |
| `PATCH` | no | **not inherently** | Partial updates; concurrency is guarded by `expectedVersion` where a lost update matters |
| `DELETE` | no | yes | **Archive operations only.** No route deletes an academic record. |

`PUT /attendance/sessions/:id/records` is a full replacement of the session's record set
and is therefore naturally idempotent; the `idempotency-key` is still supported because a
retry after a dropped connection should not re-run side effects such as notifications.
