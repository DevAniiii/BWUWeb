# Security Model

**Status:** the transport controls, MongoDB hardening, redaction list, environment
refinements, rate limiting and idempotency behaviour are **verified** against
`apps/api/src`. Threat controls that depend on unimplemented components — the audit
writer, the `multer` upload path, the CSRF verification middleware and the service
scope checks — are **design intent** and are marked as such in the threat table.

## 1. What is being protected

| Asset | Why it matters | Primary control |
| --- | --- | --- |
| Attendance records | They decide eligibility. A silent edit changes whether a student can sit an examination. | Optimistic concurrency, correction window, audit log, append-only revisions |
| Internal assessment marks | They are visible to the student and contribute to an internal total. A wrong mark is an academic-integrity failure. | Explicit publication state, per-read publication re-check, immutable revisions |
| Credentials | Password reuse makes a credential compromise a multi-system incident. | Argon2id, `HttpOnly` cookie, no credential ever logged or cached |
| Session identifiers | They are the credential. | 256-bit CSPRNG identifiers, server-side storage, instant revocation |
| Student personal data | Contact and guardian details; breach liability with no academic benefit | Data minimisation by omission |
| The audit log | It is the record of what happened. If it can be edited, nothing else can be trusted. | Append-only, no update or delete path exposed |

## 2. Threat model

Residual risk is stated after the implemented controls, not after the intended ones.

| # | Threat | Control | Residual risk |
| --- | --- | --- | --- |
| 1 | **Broken access control** — a caller reaches a record they should not | Two-layer model: permission check for the action, resource-scope check for the record. Scope is enforced in services, never in route guards or UI. Scope denials return a vague message so record existence is not disclosed. | **Medium until the service-layer scope checks are verified.** The permission layer is fully specified and unit-tested; the scope layer is design intent. This is the single most important item to review. |
| 2 | **Unauthorised academic record modification** — attendance or a mark changed without authority | `attendance:record:correct` and `assessment:result:correct` are separate permissions from `:write`. Published marks are corrected only by an administrator and recorded in `assessment_result_revisions` **in addition to** the audit log. `expectedVersion` rejects an edit against a stale read rather than silently overwriting. Records lock after `correctionWindowHours`. | Low. The remaining risk is an administrator with legitimate authority making an inappropriate correction; that is a governance control, not a technical one, and it is fully audited. There is no second-approver rule — see [KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md). |
| 3 | **XSS** — injected script steals a credential or acts as the user | The session cookie is `HttpOnly`, so `document.cookie` cannot read it. The CSRF secret never leaves the server. API responses are JSON with `Content-Type` controlled and CSP `default-src 'none'`. React escapes interpolated values by default. | Low for token theft. XSS would still allow an attacker to act as the user within the session, including triggering mutations — but not to exfiltrate a durable credential. The CSRF token is readable by design, which is acceptable because it is useless without the session cookie. |
| 4 | **CSRF** — a cross-site request performs a mutation with the victim's cookie | Double-submit token derived as `HMAC-SHA256(csrfSecret, "csrf:" + sessionId)`, sent in `x-csrf-token`, compared with `timingSafeEqualString`. `SameSite=Lax` on both cookies withholds them from cross-site subrequests. CORS does not reflect an arbitrary origin and requires `credentials`. `allowedHeaders` is a closed allow-list. | Low. `SameSite=Lax` means a top-level cross-site `GET` still carries the cookie, but no mutation is reachable by `GET`. The CSRF verification middleware could not be found in the repository and is design intent — until it exists, the double-submit control is **not in force** and the residual risk is **high**. |
| 5 | **NoSQL operator injection** — `{"email": {"$gt": ""}}` from a request body reaches a Mongo filter | `mongoose.set("sanitizeFilter", true)` wraps query values in `$eq`, neutralising operator objects. `strictQuery` is enabled. `strict: 'throw'` on every schema rejects unknown fields. Zod validation means a handler reads `req.validated`, not `req.body`. | Low. `sanitizeFilter` is applied globally before any model is compiled, so it is not possible for a module to opt out without removing the setting. |
| 6 | **Mass assignment** — a request body sets a field the caller must not control (`role`, `permissions`, `tokenVersion`) | Every route validates against a contract schema that declares exactly the writable fields; the parsed object contains only those. Responses are built from DTO mappers, never a document spread. Unknown keys are silently absent rather than explicitly blocked, which is safe because the service can only write fields the schema produced. `strict: 'throw'` catches a service that tries to write an undeclared field. | Low. A Mongoose `StrictModeError` is treated as a bug (`INTERNAL_ERROR`) rather than a client error, so a bypass is loud. |
| 7 | **Session weaknesses** — fixation, theft, indefinite lifetime, unrevocable sessions | Identifiers are 256 bits of CSPRNG output, regenerated at sign-in. The cookie is `HttpOnly`, `SameSite=Lax`, `Secure` in production. Idle and absolute timeouts are both enforced, and `touch` refuses to extend past the absolute ceiling. `tokenVersion` revokes every session on a credential or privilege change. A corrupt record is deleted rather than tolerated. | Low. The one accepted cost is that the resolved permission set is frozen at issue, so a role-bundle change takes effect at the next sign-in unless `tokenVersion` is bumped. See [authentication.md](authentication.md). |
| 8 | **Sensitive data exposure** — a secret in a log, an error response, a health endpoint or a cache value | Pino redaction list covers cookies, `authorization`, `x-csrf-token`, `idempotency-key`, `set-cookie`, `password`/`passwordHash`/`temporaryPassword`/`token`/`csrfToken`/`sessionId`/`secret`, and nested forms via `*.` wildcards; connection strings via `*.uri`, `*.connectionString`, `*.MONGODB_URI`, `*.REDIS_URL`, `*.REDIS_PASSWORD`, `*.SESSION_SECRET`. Only expected failures describe themselves; anything else returns a generic `INTERNAL_ERROR` with a correlation id and never a stack trace. `redactUri` and `redactRedisUrl` strip credentials before a URI is logged or exposed. `passwordHash` is `select: false`. Credential material is never cached. | Low. The redaction list is the primary control and is verified. A future field name that looks unlike a credential would need to be added explicitly; this is why the audit writer also uses an allow-list at the call site rather than relying on redaction alone. |
| 9 | **Insecure file upload** — a large or executable file consumed by the API | `multer` with type and size validation. `IMPORT_UPLOAD_LIMIT_BYTES` caps CSV uploads at 8 MiB (default); `REQUEST_BODY_LIMIT_BYTES` caps JSON at 1 MiB. `PAYLOAD_TOO_LARGE` (413) and `UNSUPPORTED_MEDIA_TYPE` (415) are part of the error contract. Imports are two-phase, so a file is parsed and validated before anything is written. | **Medium.** The JSON body limit is verified. The `multer` configuration is design intent. The design avoids the usual execution risk by parsing CSV into staged documents rather than executing or serving the file, and by storing nothing on the API's local disk. |
| 10 | **Dependency risk** — a transitive package introduces a vulnerability | Dependency auditing in CI; exact versions pinned in `package.json` with no range specifiers; a committed `pnpm-lock.yaml`; `onlyBuiltDependencies` in `pnpm-workspace.yaml` restricts which packages may run install scripts, so a compromised transitive dependency cannot silently execute at install time. | Medium, and inherent. Auditing catches disclosed vulnerabilities, not a fresh supply-chain compromise. `onlyBuiltDependencies` is the meaningful reduction: it is an allow-list, not a deny-list. |
| 11 | **Denial of service** — an expensive query or unbounded page turns into an outage | `MAX_PAGE_SIZE` 200; `sortBy` validated against a per-endpoint allow-list so an unindexed sort cannot be requested; `REQUEST_TIMEOUT_MS` 30 s returns a definitive `SERVICE_DEGRADED` rather than holding the socket; Redis commands have a hard timeout; Mongo `bufferCommands: false` means an unreachable database returns a fast 503 instead of queueing; bounded reconnect attempts prevent a reconnect storm turning a Redis restart into an API outage. | Low to medium. Rate limiting is the main control and is verified, with the documented weakening when Redis is down (per-instance counters, up to N× the intended limit across N replicas). |
| 12 | **Account enumeration** | Failed sign-in does not distinguish "no such account" from "wrong password" in shape or timing class; Argon2 verification failure returns `false` rather than throwing. Password reset always responds `202` with an identical body. | Low. Response-body and error-code enumeration are closed. Timing enumeration is mitigated but not proven eliminated; a constant-time dummy verification for unknown accounts is the standard hardening and is not visible in the code. |
| 13 | **Privilege escalation through configuration** | `resolvePermissions` ignores unknown permission strings rather than trusting them; a permission that is both granted and revoked is rejected; the administrator bundle is the catalogue itself, so a new permission cannot be omitted by oversight. | Low. An administrator with `permission:manage` can grant themselves anything, which is inherent to the role; the change is audited (`permissions.role_updated`). |
| 14 | **Insider misuse of bulk operations** | CSV imports are two-phase and durable, so the exact staged rows are inspectable before commit. Exports and imports both write audit entries (`data.exported`, `import.committed`, `import.failed`). | Medium. A privileged insider can still export data they are entitled to read. The controls limit surprise, not authorised misuse. |

## 3. Transport controls

Verified in `apps/api/src/infra/http/security.ts`. These middlewares are the **first**
thing applied to a request so a hostile or oversized payload is rejected before any
handler, validator or database call sees it. The ordering is part of the security
model.

| Control | Setting | Note |
| --- | --- | --- |
| `trust proxy` | from `TRUST_PROXY`, default `loopback` | Explicit, because it decides whether `req.ip` honours `X-Forwarded-For` and therefore whether rate limits can be spoofed. A mis-set value is a security bug. A plain integer is parsed as a hop count. |
| `x-powered-by` | disabled | No reason to help an attacker fingerprint the framework version. |
| Helmet CSP | `default-src 'none'`, `base-uri 'none'`, `form-action 'none'`, `frame-ancestors 'none'`, `sandbox` | The API returns JSON, never HTML, so nothing may be loaded, framed or executed. A second middleware re-applies the policy if no `Content-Security-Policy` header is present, so a later middleware cannot widen it by accident. |
| HSTS | `maxAge` 63 072 000, `includeSubDomains`, `preload` — production only | Set at the API as well as the proxy so a direct-to-API deployment is protected. |
| Referrer policy | `no-referrer` | — |
| `Cross-Origin-Resource-Policy` | `same-site` | — |
| `Cross-Origin-Opener-Policy` | `same-origin` | — |
| `Cross-Origin-Embedder-Policy` | disabled | Requiring COEP would break nothing here, but it is unnecessary for a JSON API. |
| `X-Frame-Options` | `deny` | — |
| `X-Content-Type-Options` | `nosniff` | — |
| `X-Permitted-Cross-Domain-Policies` | `none` | — |
| `Origin-Agent-Cluster` | enabled | — |
| `dnsPrefetchControl` | disabled | — |
| CORS `origin` | Closed allow-list from `CORS_ORIGINS` | A request with no `Origin` (same-origin or non-browser) is allowed. An unlisted origin is refused and logged at warn. A wildcard is rejected in production by an environment refinement. |
| CORS `credentials` | `true` | Required for the session cookie. |
| CORS `allowedHeaders` | `content-type`, `accept`, `x-csrf-token`, `idempotency-key`, `x-request-id` | A closed list, not a reflected origin or header echo. |
| CORS `exposedHeaders` | `x-request-id`, rate-limit fields, `Retry-After` | The client can read the correlation id, which is what makes a support report actionable. |
| CORS `methods` | GET, POST, PATCH, PUT, DELETE, OPTIONS | — |
| Cookie parser | signed with `SESSION_SECRET` | — |
| Body parsing | `express.json` with `limit`, `strict: true`, `type` limited to JSON | `urlencoded` is **deliberately not enabled**: the API accepts JSON and multipart only, so there is no parser for a form post to exploit and CSRF protection does not have to account for one. `strict` rejects a bare string or number, closing a class of JSON-parser confusion attacks. |
| Body-parser errors | translated to the error contract | 413 → `PAYLOAD_TOO_LARGE`; parse failure → `VALIDATION_FAILED`; unsupported charset/encoding → `UNSUPPORTED_MEDIA_TYPE`. |

## 4. Secret management

Verified in `apps/api/src/config/env.ts`. Configuration is parsed once at process
start into a frozen object, and **nothing else in the codebase reads `process.env`**.
That means there is exactly one place to audit for secret handling.

| Secret | Rule | Enforcement |
| --- | --- | --- |
| `SESSION_SECRET` | Minimum 32 characters | Schema `min(32)`. A shorter value fails at boot. |
| `SESSION_SECRET` in production | Must not equal the development placeholder | `superRefine` rejects `development-only-session-secret-change-me` in production |
| `COOKIE_SECURE` in production | Required | `superRefine` rejects a non-secure cookie in production even if `NODE_ENV=production` was set without it |
| `CORS_ORIGINS` in production | Wildcard forbidden | `superRefine` rejects `*` in production |
| `REDIS_REQUIRED` in production | Required | `superRefine` rejects a production configuration that would run without Redis, because sessions, rate limiting and revocation depend on it |
| `MONGODB_URI` | Required | `min(1)` |
| `REDIS_URL` or `REDIS_HOST` + `REDIS_PORT` | One form required | `superRefine` |
| `MONGODB_MIN_POOL_SIZE` ≤ `MONGODB_MAX_POOL_SIZE` | Required | `superRefine` |
| `ALLOW_DESTRUCTIVE_SCRIPTS` | Defaults false | Seed scripts must not run against production |

Operational rules that follow:

1. **Secrets are supplied by the environment, never committed.** `.env` is ignored;
   `.env.example` is the only committed file and contains placeholders.
2. **A misconfigured deployment fails at boot, loudly.** `ConfigurationError` lists
   every issue with its path, rather than throwing `undefined is not a function` on
   the first request that happens to need the missing value.
3. **Secret rotation is a restart.** `SESSION_SECRET` signs cookies and derives CSRF
   tokens; changing it invalidates all sessions and all outstanding CSRF tokens. That
   is the intended effect of a rotation and should be performed during a maintenance
   window. `tokenVersion` is not a secret.
4. **Connection strings are redacted before they are used in output.**
   `redactUri` and `redactRedisUrl` replace the credentials with `***:***` for logging
   and health output.
5. **Redis and MongoDB credentials should be scoped.** The deployment documentation
   requires a dedicated Redis user and a MongoDB database user limited to the
   application's database; neither should be an administrator account.

## 5. Log redaction rules

Verified in `apps/api/src/infra/logger.ts`. Redaction is configured centrally rather
than trusted to call sites: a single `logger.info({ user })` must not be able to write
a password hash or a session cookie to disk.

| Category | Redacted paths |
| --- | --- |
| Request and response headers | `req.headers.cookie`, `req.headers.authorization`, `req.headers['x-csrf-token']`, `req.headers['idempotency-key']`, `res.headers['set-cookie']` |
| Credentials on our own payloads | `password`, `currentPassword`, `newPassword`, `temporaryPassword`, `passwordHash`, `password_hash` |
| Nested forms | `*.password`, `*.currentPassword`, `*.newPassword`, `*.temporaryPassword`, `*.passwordHash` |
| Tokens and identifiers | `*.token`, `*.accessToken`, `*.refreshToken`, `*.csrfToken`, `*.sessionId`, `*.sid`, `*.secret`, `*.passwordResetToken` |
| Connection strings | `*.uri`, `*.connectionString`, `*.MONGODB_URI`, `*.REDIS_URL`, `*.REDIS_PASSWORD`, `*.SESSION_SECRET` |

The censor is the literal string `[redacted]` and the key is **kept** (`remove: false`),
so a reader can see that a value existed and was withheld rather than wondering whether
the field was absent.

Three gaps are closed elsewhere rather than by redaction:

- **Free-text content is bounded separately.** `truncateForAudit` truncates strings to
  500 characters and arrays to 20 entries, so a change record describes what happened
  without becoming a second copy of the record.
- **The audit writer uses an allow-list.** Services pass an explicit snapshot of the
  fields that changed; redaction is a backstop, not the primary control. This is the
  distinction that matters, because redaction can only redact a key it recognises.
- **Errors are not forwarded.** `serialiseError` puts the stack in the log, and the
  error handler never puts it in the response.

Structured logging has a security benefit beyond redaction: every line is JSON with a
stable base (`service`, `env`, `instance`) and a `requestId`, so an incident can be
reconstructed without parsing prose and without enabling a debug mode in production.

## 6. Data minimisation on student PII

The stance is **collect what the academic process requires, and nothing that merely
might be useful later.**

| Data | Collected | Why |
| --- | --- | --- |
| Full name, enrolment number | yes | Identity within the institution; also a sign-in identifier |
| Institutional email, phone | yes | Contact |
| Guardian name and phone | yes | Attendance escalation; the institution contacts a guardian for a shortage |
| Date of birth | yes, optional | Required by some institutional reports |
| Photograph URL | yes, optional | Roster recognition during attendance marking |
| Programme, batch, section, roll number | yes | Academic placement |
| National identifier (Aadhaar, PAN, passport) | **no** | Adds breach liability for no academic benefit |
| Home address | **no** | Not needed by any in-scope workflow |
| Category, caste, religion | **no** | Out of scope; a sensitive attribute with no use in attendance or internal assessment |
| Bank account, IFSC | **no** | Fees and payroll are out of scope |
| Medical information | **no** | Not needed |
| Biometrics | **no** | Photographs only |

Further rules:

1. **No real student data in fixtures or tests.** Test data is synthetic by policy.
   See [operations/testing.md](../operations/testing.md).
2. **Student data never leaves an authorised response.** A DTO is the only shape that
   crosses the network, and the student-facing DTOs omit email, phone and guardian
   details — a student reading their own record does not need to be handed a copy of
   the institution's contact data for them, and a classmate can never reach it.
3. **Credentials are not personal data in transit.** `passwordHash` is `select: false`;
   reset tokens are stored only as SHA-256 digests; session records live in Redis with
   a TTL and are never cached in the JSON cache.
4. **Retention is explicit.** `retention.auditLogRetentionDays` defaults to 1825 days
   with `0` disabling purge; `notificationRetentionDays` 180; `jobRetentionDays` 30;
   `idempotencyRetentionHours` 24. Academic records are never purged — they are
   archived.
5. **A data-subject request is answered by archive, not delete,** except where the
   institution's legal position requires otherwise. A student's attendance history is
   an institutional record, not merely their own data; deleting it would falsify the
   register.

## 7. What is deliberately not done

| Not done | Reason |
| --- | --- |
| Storing a JWT in the browser | See [adr/0003-server-side-sessions-over-jwt.md](../adr/0003-server-side-sessions-over-jwt.md) |
| A WebSocket or SSE channel | A persistent connection widens the attack surface and complicates statelessness for no academic benefit; notifications are polled |
| Server-side rendering of untrusted HTML | The API returns JSON only; there is no HTML templating path to exploit |
| A `role === "admin"` route check anywhere | Role checks do not survive contact with a real institution and are the classic source of broken access control |
| Returning a database document | Every response is mapped to a DTO, so internal fields cannot leak by default |
| Trusting a client-supplied `studentUserId` | Student-scoped reads take the identity from the session |
| A second-approver rule for administrator corrections | Deliberately not in this release; recorded as an accepted limitation |
| Multi-factor authentication | Not in this release. `sessionSecurity.rotateSessionOnPrivilegeChange` and `privilegeVerifiedAt` on the session record exist as the two hooks a re-authentication step would use. |

## 8. Security review checklist

Use this when reviewing a change to `apps/api`:

- [ ] Does the route have a permission guard naming the **narrowest** permission?
- [ ] Does the service re-check resource scope for the specific record?
- [ ] Does any new field in a request body come from the schema, not from a spread?
- [ ] Does the response go through a DTO mapper rather than returning a document?
- [ ] Is the mutation idempotent, or does it have a natural unique key?
- [ ] Does the mutation declare an `InvalidationPlan`?
- [ ] Does a new log field contain anything credential-like or personal?
- [ ] Does a new error path use an `AppError` with a catalogue code, and will an
      unexpected error still be reduced to `INTERNAL_ERROR`?
- [ ] If the change adds a permission, is it in `PERMISSIONS`, `PERMISSION_CATALOGUE`
      and a group, and does the administrator bundle pick it up automatically?
- [ ] If the change adds a collection, are its unique indexes declared and is
      `COLLECTIONS` updated?
