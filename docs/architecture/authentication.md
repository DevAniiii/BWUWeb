# Authentication

**Status:** the session record shape, Redis storage layout, CSRF derivation, cookie
attributes, Argon2id parameters, timeouts and the fail-closed behaviour are
**verified** against `apps/api/src/infra/session/session-store.ts`,
`apps/api/src/infra/crypto/tokens.ts`, `apps/api/src/infra/crypto/password.ts`,
`apps/api/src/infra/http/security.ts`, `apps/api/src/config/env.ts` and
`packages/contracts/src/auth.ts`. The HTTP routes themselves are **design intent** —
no router was registered in the repository at the time of writing.

## 1. Architecture: server-side sessions, not stateless tokens

An authenticated principal is a **session record stored in Redis**, addressed by an
opaque random identifier carried in an HTTP-only cookie.

| Concern | Decision |
| --- | --- |
| Session storage | Redis, one key per session |
| Session identifier | 256 bits from `randomBytes(32).toString("base64url")` — never guessable, never sequential |
| Transport | Cookie `ams_sid`, `HttpOnly`, `SameSite=Lax`, `Secure` in production, `Path=/` |
| Revocation | Delete the Redis key — immediate |
| Bulk revocation | `tokenVersion` on the account; a session whose version is behind is rejected |
| CSRF | Double-submit token derived as `HMAC-SHA256(csrfSecret, "csrf:" + sessionId)`, sent in `x-csrf-token`, compared constant-time |
| Failure mode | **Fail closed.** Redis unreachable ⇒ 503 `DEPENDENCY_UNAVAILABLE` for authenticated routes |
| Cost | One Redis round trip per authenticated request |

The full reasoning, including the rejected JWT alternative, is in
[adr/0003-server-side-sessions-over-jwt.md](../adr/0003-server-side-sessions-over-jwt.md).

## 2. The session record

Verified against `SessionRecord` in
`apps/api/src/infra/session/session-store.ts`:

| Field | Type | Mutable | Purpose |
| --- | --- | --- | --- |
| `id` | string | no | The session identifier; the same value the cookie carries |
| `userId` | string | no | The account |
| `roles` | string[] | no | Roles held when the session was issued |
| `primaryRole` | string | no | The portal the account lands in |
| `permissions` | string[] | no | The **resolved** permission set at issue time (role bundle → institutional overrides → account grants → account revocations) |
| `tokenVersion` | number | no | The account's `tokenVersion` at issue time |
| `csrfSecret` | string | no | Per-session secret used to derive the CSRF token; never leaves the server |
| `createdAt` | number | no | Epoch ms |
| `lastSeenAt` | number | yes | Epoch ms; updated by `touch` |
| `expiresAt` | number | no | Epoch ms; the absolute ceiling, never extended by activity |
| `ipAddress` | string \| null | no | Recorded at issue; shown on the security page |
| `userAgent` | string \| null | no | Recorded at issue; shown on the security page |
| `rememberMe` | boolean | no | Whether the remember-me lifetime applied |
| `privilegeVerifiedAt` | number \| null | no | When a sensitive action was last re-confirmed |

Redis key layout (verified):

| Key | Holds |
| --- | --- |
| `{<prefix>:sess}:<sessionId>` | The JSON session record, with a TTL |
| `{<prefix>:sess}:u:<userId>` | A JSON array of that account's session ids, bounded to the **50 most recent** |

Both keys carry the `{...}` hash tag, so on a Redis Cluster they would land in the
same slot. The prefix comes from `REDIS_KEY_PREFIX`, default `ams`.

The user index is a JSON array rather than a Redis `SET` because the
`KeyValueStore` contract deliberately exposes no set primitives. At realistic session
counts per account — single digits — the read-modify-write cost is irrelevant, and
keeping the store contract minimal is what makes the in-memory fallback trustworthy.
The array is bounded to 50 entries so an attacker cannot grow it without limit by
signing in repeatedly; the oldest entries are dropped and simply expire on their own.

**Note on permissions being frozen at issue time.** The resolved set is stored in the
record, so a change to the account's role bundle takes effect on the next sign-in, not
on the next request. The mechanisms that must take effect immediately — suspension,
deactivation, password change, explicit sign-out-everywhere — all bump `tokenVersion`
and thereby invalidate the session outright. This is a deliberate distinction between
"this token is no longer valid" (immediate) and "this account's capability set has
changed" (required to re-establish).

## 3. Cookie and CSRF flow

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant A as API
    participant S as Redis session store
    participant M as MongoDB

    Note over B,A: 1 — Sign in
    B->>A: POST /api/v1/auth/login { identifier, password, rememberMe }
    A->>A: rate limit by IP and by (IP, identifier)
    A->>S: availability check
    alt Redis unavailable
        S-->>A: unavailable
        A-->>B: 503 DEPENDENCY_UNAVAILABLE
    end
    A->>M: load account, explicitly selecting passwordHash
    A->>A: verify with Argon2id; on failure increment failedLoginAttempts
    A->>A: check status active, lockedUntil, mustChangePassword
    A->>A: needsRehash(digest)? rehash and store
    A->>S: create session record (csrfSecret = random)
    S-->>A: session with id
    A-->>B: 200 { user, csrfToken, expiresAt, degraded:false }<br/>Set-Cookie: ams_sid=...; HttpOnly; SameSite=Lax; Secure<br/>Set-Cookie: ams_csrf=<token>; SameSite=Lax; Secure (readable by JS)

    Note over B,A: 2 — Authenticated mutation
    B->>A: POST ... with Cookie: ams_sid=...; ams_csrf=...<br/>Header: x-csrf-token: <token>
    A->>S: GET session
    S-->>A: session record
    A->>A: recompute expected = HMAC-SHA256(csrfSecret, "csrf:" + sessionId)
    A->>A: timingSafeEqualString(expected, header) — constant time
    alt mismatch or missing
        A-->>B: 403 PERMISSION_DENIED / CSRF rejection
    end
    A->>A: permission check (may this account attempt this action?)
    A->>A: resource-scope check (…on this offering / student / section?)
    A->>M: perform the change
    A-->>B: 200 { data }

    Note over B,A: 3 — Session touch on every authenticated request
    A->>S: touch(sessionId, idleTtl, maxAbsoluteExpiry)
    Note over A,S: remainingMs = min(absoluteExpiry - now, idleTtl)<br/>if remainingMs <= 0: destroy and treat as expired
```

### Cookie attributes

Verified in `apps/api/src/infra/http/security.ts`:

| Attribute | Session cookie `ams_sid` | CSRF cookie `ams_csrf` |
| --- | --- | --- |
| `httpOnly` | **true** | false — the client must read it to echo it in a header |
| `sameSite` | `lax` | `lax` |
| `secure` | `COOKIE_SECURE`, defaulting to true in production | same |
| `path` | `/` | `/` |
| `domain` | `COOKIE_DOMAIN` if set | same |
| `maxAge` | Session lifetime | Session lifetime |

`SameSite=Lax` keeps the cookie on top-level navigations, so a bookmark still works,
while withholding it from cross-site subrequests. That is the CSRF defence which
complements the double-submit token; neither is relied on alone.

The CSRF cookie contains **no secret**. The server recomputes the expected value from
the session record, so a token captured from one session is useless in another, and
the server never has to persist the token itself.

Constant-time comparison is mandatory here. `timingSafeEqualString` in
`apps/api/src/infra/crypto/tokens.ts` compares buffers and returns early only on a
length mismatch, because `===` short-circuits on the first differing byte and leaks
the length of a shared prefix to an attacker who can measure response times. The same
helper guards every comparison of client-supplied material against stored material.

## 4. Password hashing

Verified in `apps/api/src/infra/crypto/password.ts` and
`apps/api/src/config/env.ts`:

| Parameter | Default | Bounds | Environment variable |
| --- | --- | --- | --- |
| Algorithm | Argon2id | — | — |
| Memory cost | 19 456 KiB (19 MiB) | 8 192 – 1 048 576 | `ARGON2_MEMORY_KIB` |
| Time cost | 2 | 1 – 10 | `ARGON2_TIME_COST` |
| Parallelism | 1 | 1 – 16 | `ARGON2_PARALLELISM` |
| Output length | 32 | fixed | — |

This sits at the OWASP-recommended operating point: roughly 50–100 ms per hash on
server hardware — imperceptible during sign-in, ruinous at scale for a cracking rig.

**Bcrypt is rejected** for two concrete reasons: it silently truncates input at 72
bytes, so two long passphrases sharing a prefix collide, and its memory cost is fixed
at 4 KiB, which no longer meaningfully constrains an attacker with commodity
hardware.

**Parameter upgrades do not invalidate existing hashes.** Argon2 stores its parameters
in the PHC string (`$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`), and
`needsRehash` parses that string and compares `m`, `t` and `p` against the current
configuration. A digest produced with weaker parameters is rehashed transparently on
the next successful sign-in. A digest that cannot be parsed returns `true` from
`needsRehash`, so a malformed value is upgraded rather than trusted.

Verification failures are returned as `false` rather than thrown. A malformed digest
in the database must not turn a sign-in attempt into a 500, and the caller must not be
able to distinguish "no such account" from "wrong password" by response shape or
timing class.

Password policy (`packages/contracts/src/common/primitives.ts`, verified):

| Rule | Value |
| --- | --- |
| Minimum length | 12 |
| Maximum length | 200 |
| Lowercase required | yes |
| Uppercase required | yes |
| Digit required | yes |
| Deny-list | 10 common passwords, matched case-insensitively |

Length is the dominant factor in resisting offline cracking, so the floor is 12
characters. The deny-list blocks the passwords that appear first in every credential
dump; it is not a substitute for the length requirement. A symbol is **not** required,
because forced composition rules push users toward predictable substitutions.

## 5. Session lifecycle and timeouts

Policy values are stored in `institutional_settings.security` (verified) and default
as follows:

| Setting | Default | Bounds | Effect |
| --- | --- | --- | --- |
| `idleTimeoutMinutes` | 60 | 5 – 1440 | A session with no requests for this long is discarded |
| `absoluteTimeoutHours` | 12 | 1 – 720 | Absolute lifetime regardless of activity |
| `rememberMeTimeoutDays` | 14 | 1 – 90 | Applied to sessions created with `rememberMe` |
| `maxFailedLoginAttempts` | 8 | 3 – 50 | Consecutive failures before the account locks |
| `lockoutMinutes` | 15 | 1 – 1440 | Duration of the lock (`lockedUntil`) |
| `rotateSessionOnPrivilegeChange` | true | — | Force re-authentication after a privilege change |

Progress through the lifecycle:

```mermaid
stateDiagram-v2
    [*] --> Anonymous
    Anonymous --> Authenticating: POST /auth/login
    Authenticating --> Anonymous: invalid credentials<br/>(failedLoginAttempts += 1)
    Authenticating --> Locked: attempts >= maxFailedLoginAttempts
    Locked --> Anonymous: lockoutMinutes elapsed
    Authenticating --> Active: credentials verified, session created
    Active --> Active: touch() extends idle window<br/>up to the absolute ceiling
    Active --> Expired: idle window passed
    Active --> Expired: absolute ceiling reached
    Active --> Revoked: sign-out (key deleted)
    Active --> Revoked: tokenVersion bumped on the account
    Active --> PasswordChangeRequired: mustChangePassword is true
    PasswordChangeRequired --> Active: password changed<br/>(tokenVersion bumped, sessions re-issued)
    Expired --> [*]
    Revoked --> [*]
```

Mechanics, verified:

- **`touch` refuses to extend past the absolute ceiling.**
  `remainingMs = Math.min(maxAbsoluteExpiryMs - now, idleTtlSeconds * 1000)`; if that
  is not positive, the session is destroyed and treated as expired. Activity can
  therefore never extend a session beyond `absoluteTimeoutHours`.
- **Expiry is absolute and set at creation.** `expiresAt` is written once and is not
  rewritten by `touch`; the Redis TTL is what is extended. Reading a Redisexpired
  record therefore returns `null` and the session is gone.
- **A corrupt record is removed, not tolerated.** If the stored JSON cannot be parsed,
  the record is deleted and treated as absent, so a client cannot be wedged into a
  permanent error loop.
- **An expired or invalid session clears the cookies.** On `SESSION_EXPIRED` or
  `SESSION_INVALID`, the error handler clears both cookies; otherwise the browser keeps
  presenting a credential the server has already rejected and every subsequent
  navigation fails identically.
- **Sessions are listed for the holder.** `GET /auth/sessions` (design intent) returns
  `authSessionDtoSchema` entries with a `current` flag, so a user can see where they
  are signed in and sign out a device they do not recognise.

## 6. Revocation

Three mechanisms, in increasing blast radius:

| Mechanism | Operation | Effect | Latency |
| --- | --- | --- | --- |
| Sign out this device | `DEL {ams:sess}:<sessionId>` and remove from the user index | That session only | Immediate |
| Sign out every device | `destroyAllForUser(userId)` — delete all ids in the user index and the index itself | All sessions for one account | Immediate |
| Invalidate by credential | `INCR`/set `users.tokenVersion` | Every session issued under the previous version is rejected when it is next looked up | Immediate on next request |

`tokenVersion` is the mechanism that makes "sign out of all devices after a password
change" work without enumerating session keys. It is bumped on: password change,
password reset, a role or permission change, account suspension, and an explicit
"sign out everywhere".

**`destroyAllForUser` requires Redis to work.** It calls `assertAvailable()` first,
so an operator cannot believe sessions were revoked when the revocation silently
failed. The caller receives 503 `DEPENDENCY_UNAVAILABLE`, which is correct: a
security action that did not happen must not be reported as successful.

## 7. Password reset

Two flows exist, and both avoid disclosing whether an address is registered.

### 7.1 Self-service reset

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant A as API
    participant M as MongoDB
    participant Q as Mail delivery

    U->>A: POST /auth/password/forgot { email }
    A->>A: rate limit by IP
    A->>M: look up account by email
    alt account exists and is active
        A->>A: token = randomBytes(32).base64url; store SHA-256(token) only
        A->>M: insert password_reset_tokens { userId, tokenHash, expiresAt }
        A->>Q: enqueue reset message (job if bulk, inline otherwise)
    else no account, or suspended
        A->>A: do nothing, but still take comparable time
    end
    A-->>U: 202 { accepted:true, message } — identical in both cases

    U->>A: POST /auth/password/reset { token, newPassword }
    A->>A: validate newPassword against passwordSchema
    A->>M: find by SHA-256(token), check not used and not expired
    A->>M: withTransaction: set passwordHash, passwordChangedAt,<br/>tokenVersion += 1, mustChangePassword = false, mark token used
    A->>A: destroyAllForUser(userId) — every existing session is invalidated
    A-->>U: 200 { success:true }
```

Rules that make this safe:

- **The token is never stored.** Only its SHA-256 digest is persisted, so a database
  disclosure does not yield usable reset links. SHA-256 is correct here rather than a
  slow KDF: a 256-bit random token has no guessable structure.
- **Single use.** `usedAt` is set in the same transaction that changes the password; a
  replayed token is rejected because it is already used.
- **Short lived.** `expiresAt` is short and a TTL index removes the row.
- **Enumeration is not possible.** The endpoint always responds `202` with an identical
  body whether or not the address exists (`packages/contracts/src/auth.ts`,
  `forgotPasswordRequestSchema`).
- **Every existing session dies.** `tokenVersion` is bumped, so an attacker who already
  had a session loses it. This is the property a stateless JWT cannot provide without
  reintroducing a session lookup.

### 7.2 Administrative reset

An administrator can reset a password directly
(`resetAccountPasswordRequestSchema`). When `newPassword` is omitted the API generates
a strong temporary password and returns it **exactly once**. Generation uses
`generateTemporaryPassword`, which uses a CSPRNG and excludes visually ambiguous
characters (O/0, I/l/1) because these passwords are dictated and handwritten in
practice. `requirePasswordChange` defaults to true, so the temporary credential cannot
become a permanent one.

## 8. The rejected alternative: stateless JWT

This was considered and rejected. The reasoning is recorded here in full because it is
the security decision most likely to be revisited.

### What a JWT would have given us

- **No session lookup on the request path.** The token carries the claims; verification
  is a local signature check. This removes one Redis round trip per request and one
  hard dependency from the read path.
- **Trivial horizontal scaling.** Any replica can verify any token with the public key.
  No shared state at all.
- **Natural fit for third-party consumers.** An external system could call the API with
  a bearer token without participating in a cookie session.

### Why it was rejected anyway

1. **Revocation requires the thing we were avoiding.** Suspending an account, changing
   a role or forcing a sign-out must take effect promptly. A JWT is valid until it
   expires unless a denylist is consulted — and a denylist is a shared lookup on the
   request path, which is exactly the session lookup the JWT was meant to remove. Once
   the denylist exists, the JWT has all the costs of a session and none of the
   simplicity.
2. **Short expiry is a workaround, not a solution.** Reducing the token lifetime to
   minutes bounds the revocation window, but it forces a refresh-token flow. A refresh
   token is a server-side credential with a lookup and a revocation list — a session by
   another name, plus a second token to secure.
3. **A JWT readable by JavaScript is a credential in the XSS blast radius.** Storing it
   in `localStorage` or a non-`HttpOnly` cookie means one injected script exfiltrates a
   credential valid until expiry. The session cookie is `HttpOnly`, so an XSS foothold
   cannot read it. This is the strongest argument, because XSS is the most common
   serious web vulnerability and its impact is bounded here by design rather than by
   hope.
4. **Role and permission changes would not propagate.** The claims are frozen at issue.
   An institution that revokes a permission expects it to be gone immediately, not at
   the next refresh.
5. **Claim bloat.** The resolved permission set is ~40 strings. Putting it in the token
   makes every request carry a large header; keeping it out means a lookup anyway.
6. **The cost we would be avoiding is small.** One Redis round trip on the same network
   is well under a millisecond (`apps/api/src/infra/session/session-store.ts` says so
   explicitly). The measured value of removing it does not approach the value of
   instant revocation.
7. **`SessionResponse.degraded` exists precisely because this trade was made
   knowingly.** A degraded authenticated read is not possible — authentication fails
   closed — and that is the intended behaviour of an outage.

### What we kept from the alternative

| JWT benefit | How it is preserved |
| --- | --- |
| No per-request signing overhead | Redis `GET` on a local-network instance |
| Any replica can serve any request | Sessions are in shared Redis; no sticky routing |
| Correlation through the request | `x-request-id` on every request, independent of auth |
| Bearer-token access for machine clients | **Not supported.** An external consumer must use the cookie flow or be given a session of its own. If machine-to-machine access is required later, a separate scoped credential type should be designed rather than overloading the session cookie. |

## 9. Authentication error codes

| Code | HTTP | When |
| --- | --- | --- |
| `UNAUTHENTICATED` | 401 | No session cookie, or no session record |
| `SESSION_EXPIRED` | 401 | The record existed but the idle or absolute window passed; cookies are cleared |
| `SESSION_INVALID` | 401 | The record failed validation (for example `tokenVersion` mismatch, or a corrupt record); cookies are cleared |
| `INVALID_CREDENTIALS` | 401 | Sign-in failed. Logged at warn. The response does not distinguish a missing account from a wrong password |
| `ACCOUNT_LOCKED` | 423 | `lockedUntil` is in the future |
| `ACCOUNT_SUSPENDED` | 403 | The account was suspended by an administrator |
| `ACCOUNT_NOT_ACTIVE` | 403 | `invited` — the account exists but no password has been set |
| `PASSWORD_CHANGE_REQUIRED` | 403 | `mustChangePassword` is true; only the password-change and sign-out routes are reachable |
| `RATE_LIMITED` | 429 | The sign-in throttle fired; `Retry-After` is set and `details.retryAfterSeconds` is returned |
| `DEPENDENCY_UNAVAILABLE` | 503 | Redis is unreachable and the request requires a session |

Every one of these is produced as an `AppError` with a code from the shared catalogue,
so the client branches on the code and never on the message
(`apps/api/src/infra/errors/app-error.ts`, `packages/contracts/src/common/api.ts`).
