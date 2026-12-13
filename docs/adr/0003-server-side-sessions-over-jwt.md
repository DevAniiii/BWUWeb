# 0003 — Server-side sessions over stateless JWT

## Status

Accepted

## Date

2026-12-13

## Context

The product has three roles, an authority model with per-account grants and revocations,
and academic records whose access must be revocable the moment an account is suspended or
a student leaves. Sessions must work across several stateless API replicas behind one
proxy, and the browser client is a Next.js application that calls the API on the same
origin.

Two families of solution exist:

- **Stateless bearer tokens.** A signed token carries the identity and claims; the server
  verifies a signature locally and stores nothing per session.
- **Server-side sessions.** An opaque identifier in a cookie addresses a record held in a
  shared store; the server looks the record up on each request.

Redis is already a dependency for rate limiting and caching, so a session store adds no
new infrastructure. The `SessionRecord` design and the reasoning recorded in
`apps/api/src/infra/session/session-store.ts` are verified in the repository.

## Decision

Use **server-side sessions in Redis**, addressed by an `HttpOnly` cookie, with a
per-session double-submit CSRF token.

| Element | Decision |
| --- | --- |
| Store | Redis, one key per session at `{ams:sess}:<sessionId>` plus a bounded user index at `{ams:sess}:u:<userId>` |
| Identifier | 256 bits of CSPRNG output, `base64url` encoded |
| Cookie | `ams_sid`, `HttpOnly`, `SameSite=Lax`, `Secure` in production, `Path=/` |
| CSRF | `HMAC-SHA256(csrfSecret, "csrf:" + sessionId)` in the `x-csrf-token` header, compared with a constant-time comparison; the readable `ams_csrf` cookie carries the same value |
| Revocation | Delete the Redis key, or bump `tokenVersion` on the account to invalidate every session at once |
| Failure mode | **Fail closed.** Redis unreachable ⇒ authenticated requests receive 503 `DEPENDENCY_UNAVAILABLE` |
| Timeouts | Idle (default 60 min) and absolute (default 12 h), both enforced; activity cannot extend past the absolute ceiling |
| Permission set | Resolved and stored in the session record at issue time |

## Consequences

### Positive

- **Revocation is immediate and server-controlled.** Suspending an account, changing a
  role, forcing a sign-out or completing a password reset takes effect on the next
  request. A password reset bumps `tokenVersion`, so an attacker holding a stolen session
  loses it within one request of the victim resetting their password.
- **No credential is readable by JavaScript.** The cookie is `HttpOnly`, so an XSS
  foothold cannot exfiltrate a long-lived credential. The CSRF token is readable by
  design, and it is useless without the session cookie.
- **Role and permission changes propagate** without waiting for a token refresh, provided
  `tokenVersion` is bumped for changes that must be immediate.
- **A session can be listed and killed per device.** The security page can show where the
  account is signed in, which is impossible with a pure bearer token.
- **Redis failure is safe by construction.** There is no fallback that widens access: the
  session record is the credential, so without it the request is refused.
- **The cookie is opaque.** Nothing about the account is decodable from it, so it cannot
  be used to enumerate roles or permissions.

### Negative

- **One Redis round trip per authenticated request.** On the same network this is well
  under a millisecond, and it is wrapped in a hard command timeout so a
  connected-but-unresponsive Redis cannot stall a request. It is still a dependency on
  the hot path of every authenticated request.
- **Redis becomes a security-critical dependency.** In production `REDIS_REQUIRED` is
  enforced by configuration refinement, and the API refuses to start without it. An
  outage is an authentication outage, which is why the readiness probe must consider
  `ams_redis_up`.
- **The managed Redis eviction policy can sign users out.** Session records carry a TTL
  and are therefore evictable under `volatile-lru` memory pressure. This is the sharpest
  cost of the decision and the strongest argument for a dedicated `noeviction` instance.
- **Sessions are not portable across deployments** without sharing Redis, so a
  blue/green deploy that uses separate infrastructure would sign everyone out. The
  documented rollout shares session infrastructure for this reason.
- **The stored permission set can be stale.** Because it is frozen at issue time, a
  change to the institutional role bundle takes effect at the next sign-in unless
  `tokenVersion` is bumped. This is a deliberate distinction — "this session is no longer
  valid" versus "this account's capability set changed" — but it must be understood, and
  a permission change that must be immediate has to bump the version.
- **More state to reason about.** Session lifetime, the user index, corruption handling
  and the idle-versus-absolute interaction are all things a stateless token does not
  have. Each is small; together they are real surface.

## Alternatives considered and why rejected

### Stateless JWT in an `HttpOnly` cookie

This is the strongest alternative and was rejected on revocation. A JWT is valid until it
expires; making it revocable requires a denylist or a version check on the request path,
which is the same shared lookup the JWT was meant to eliminate. Once that lookup exists,
the JWT has every cost of a session and none of the simplicity: the claims must still be
signed and verified, the token is larger than an opaque id, and the denylist needs its own
retention policy and its own failure semantics. Tuning the lifetime down to minutes
reduces the revocation window but forces a refresh-token flow — and a refresh token is a
server-side credential with a lookup and a revocation list, which is a session under a
different name.

### Stateless JWT in `localStorage` or a readable cookie

Rejected on impact. Any token readable by JavaScript is a credential in the XSS blast
radius: one injected script exfiltrates a token valid until expiry. The session cookie is
`HttpOnly`, so an XSS foothold cannot read it. An attacker with XSS can still act within
the victim's session, but they cannot walk away with a durable credential, and they lose
everything the moment the victim's password is reset.

### Encrypted (JWE) stateless tokens

Rejected. Encryption hides the claims from the client but does not make them revocable,
so the central problem is unchanged. It also makes the token larger and the failure modes
subtler (key rotation, algorithm confusion), for a confidentiality property that an opaque
identifier gives for free.

### A hybrid: short-lived JWT plus a server-side refresh token

Rejected as strictly more complex than sessions for the same result. It is two credential
types instead of one, two expiry policies instead of one, two revocation paths instead of
one, and it still requires a shared store on the refresh path. Its only advantage is that
the access token can be verified without a lookup — a saving of under a millisecond, paid
for with a class of bug (a stale access token that cannot be revoked) that this product
cannot accept for academic records.

### Sessions in a signed cookie with no server-side store

Rejected, emphatically. A signed cookie is a bearer token with worse properties than a
JWT: it is larger, it is sent on every request including static assets, and it cannot be
revoked. The `tokenVersion` mechanism that makes revocation cheap would be unavailable.

### `express-session` with a MongoDB store

Rejected in favour of an explicit `SessionStore` contract. `express-session` would have
saved perhaps a hundred lines and would have hidden the failure semantics — specifically
the fail-closed behaviour when the store is unreachable, which is a security decision
this product needs to own and test. It also stores sessions in MongoDB, which would put
the hottest read in the product on the slower store and make a database outage an
authentication outage as well as a data outage. Redis failing is already an authentication
outage; MongoDB failing should not also be.

### Session state in the database with a per-request cache

Rejected. It adds a cache-coherency problem (a revoked session still in the local cache)
to a security control, which is the worst place to introduce eventual consistency.
