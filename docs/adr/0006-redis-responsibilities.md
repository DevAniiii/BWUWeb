# 0006 — Redis responsibilities are enumerated and closed

## Status

Accepted

## Date

2026-12-13

## Context

Redis is already required for sessions. Once a second stateful store exists, the
temptation is to use it for whatever is slow: mirror a collection for fast reads, hold a
derived index, queue work. Each addition is locally reasonable and collectively produces
a system with no clear answer to "what happens if Redis is flushed?" or "which store is
authoritative for this field?".

Two facts about the deployment shape this decision:

1. **The provided managed Redis exposes an immutable `volatile-lru` eviction policy.**
   Any key with a TTL can be discarded when memory is under pressure. This cannot be
   changed by configuration.
2. **Redis is a single dependency shared by four workloads with different requirements:**
   security-critical sessions, evictable read-through caches, short-lived coordination
   keys, and job wake-up signals. They currently share one connection because they share
   one eviction policy.

## Decision

Redis is used for a **closed list** of purposes, and for nothing else.

| Purpose | State | Lives how long | Authority |
| --- | --- | --- | --- |
| **Sessions** | `SessionRecord` JSON, plus a bounded user index | Idle or absolute timeout | **Authoritative for authentication.** Losing it signs users out |
| **Temporary verification and reset codes** | Short-lived keys, single use | Minutes to hours | Authoritative until consumed; a lost code is re-requested |
| **Distributed rate limiting** | Fixed-window counters, `INCR` + `EXPIRE` | The window | Authoritative while present; losing it degrades to per-instance counters |
| **Dashboard caches** (student 180 s, faculty 120 s) | JSON values under versioned keys | TTL with ±10 % jitter | Never authoritative; recomputed from MongoDB |
| **Attendance-summary caching** (240 s) | JSON values | TTL with jitter | Never authoritative |
| **Academic-metadata caching** (1200 s) | JSON values | TTL with jitter | Never authoritative |
| **Short-lived idempotency keys** | Claim marker then stored response | 24 h default | Not authoritative; unique indexes in MongoDB are the real guard |
| **Cache version counters** | Integers, `INCR` only | No TTL | Reconstructible: a missing counter reads as `0` |
| **Job wake-up signal** | A notification that work is available | Instantaneous | **Never authoritative.** The job record is in MongoDB |

Explicitly **not** Redis:

- Any attendance record, assessment result, enrolment, session record, definition,
  correction or audit entry as the only copy.
- A mirror of any MongoDB collection.
- Any derived value that cannot be recomputed from MongoDB.
- Job state, progress or retry counters. See
  [0007-background-job-execution.md](0007-background-job-execution.md).
- Credential material of any kind. `passwordHash` is never cached, and the only secret in
  Redis is the per-session `csrfSecret`, which is part of the session record itself.
- Unpublished assessment results under a student-visible key.

The `KeyValueStore` contract is deliberately minimal — `get`, `set`, `del`, `mget`,
`incr`, `expire`, `ttl`, `setIfAbsent`, `getAndDelete`, `deleteByPrefix`, `ping` — so
that the in-memory fallback is a faithful implementation of the same contract and
"works when Redis is down" is verified rather than assumed. No pub/sub, no scripting, no
streams.

## Consequences

### Positive

- **The answer to "can we flush Redis?" is always yes.** It costs performance and signs
  users out; it never loses an academic fact. This is testable and it is tested
  implicitly by the in-memory store.
- **The answer to "where is this value authoritative?" is written down.** A new field or
  a new cache is either on the list or it is not in Redis.
- **The fallback is trustworthy.** A small contract with a complete second implementation
  means the degraded path is real code, not a stub.
- **Backups have one target.** Redis needs no backup policy, no restore verification and
  no RPO/RTO of its own.
- **Redis is replaceable.** The provider, version and topology can change without a data
  migration.
- **One connection, one eviction policy, one failure mode to reason about.**

### Negative

- **Sessions are evictable.** Because they carry a TTL and the policy is `volatile-lru`,
  a memory spike can discard a session and sign a user out. This is the sharpest negative
  consequence of the whole design and the strongest argument for a dedicated instance.
- **The rate limiter weakens when Redis is down.** Per-instance counters mean N replicas
  admit up to N times the intended traffic. Deliberately fail-restrictive rather than
  fail-open, and logged and counted, but a real weakening.
- **Idempotency protection is lost when Redis is down.** The request proceeds without
  replay protection. The database's unique constraints still prevent a duplicate record;
  what is lost is the clean "here is your earlier response" behaviour. A client retrying
  after a dropped connection could therefore see a duplicate-record error instead of the
  original success.
- **Cache and session workloads share an instance.** A cache-heavy period can push
  session keys toward eviction. Nothing in the design prevents this; only headroom and
  monitoring do.
- **The counter keys never expire.** One key per group, replaced by `INCR`. Bounded, but
  Redis is never fully empty of cache state.

## When this decision must be revisited

The workloads must be split onto separate Redis instances, or a dedicated `noeviction`
instance must be provisioned, when **any** of the following holds:

| Signal | Observable form |
| --- | --- |
| Evictions are occurring | `evicted_keys` in `INFO stats` is increasing |
| Sessions are being lost | Users report being signed out with no session timeout; session `GET` misses rise while login rate is steady |
| Memory headroom is thin | `used_memory` approaching `maxmemory` during a normal academic peak |
| Cache traffic causes latency on sessions | Redis command latency rises while `ams_cache_*` traffic rises |
| Job transport moves to a real queue | BullMQ is adopted, which requires `noeviction`; see [0007](0007-background-job-execution.md) |

The split would be: one `noeviction` instance for sessions and coordination keys, and one
evictable instance for caches. Because no authoritative data lives in Redis, this is a
configuration change and a reconnect, not a migration.

## Alternatives considered and why rejected

### A single Redis instance with no policy on what it may hold

Rejected. This is the status quo that produces the questions the decision exists to
answer. Without a closed list, the second store's contents become unknowable, and a
flush is an incident of unknown severity rather than a known one.

### A dedicated `noeviction` Redis for sessions only, from the start

Rejected for this release on cost, and explicitly accepted as debt. It is the correct
end state if any of the signals above fires. Provisioning a second instance now would add
operational surface for a risk that is only realised under memory pressure, and the
deployment documentation records the trigger rather than pretending the risk is absent.

### Memcached for the cache tier

Rejected. It would split one dependency into two, and the caches need `INCR` for version
counters, `SET NX` for idempotency claims, TTL control and `GETDEL` for single-use
tokens. Memcached has no atomic increment with TTL semantics as flexible, no ordered TTL
guarantees per key in the same way, and no equivalent of `SET NX` with a millisecond TTL.

### In-process memory for the cache tier

Rejected for the caches, used only for the rate-limit fallback. An in-process cache means
each replica has its own view, so a version bump cannot invalidate another replica's
entries — the invalidation guarantee disappears entirely. It would also make the cache
size a function of the container's memory limit, competing with the request path.

### Redis as the job queue's authoritative store

Rejected, and this is the decision that produced
[0007](0007-background-job-execution.md). With `volatile-lru`, a queued job can be
evicted and silently lost. Academic work must not be silently lost.

### A separate `KeyValueStore` implementation per purpose

Rejected. Four implementations of the same interface would multiply the code that must be
correct in the degraded path. One contract, two implementations (Redis and memory), one
set of tests.
