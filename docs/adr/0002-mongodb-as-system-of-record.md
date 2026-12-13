# 0002 — MongoDB as the system of record

## Status

Accepted

## Date

2026-12-13

## Context

The product stores a small, highly relational set of academic facts: who is enrolled on
which offering, which classes were held, who attended them, what each student scored, and
what was published to whom. It also produces derived figures that are read far more often
than the underlying facts change: attendance percentages, standings, recovery counts and
internal totals.

Two storage engines are available: MongoDB 8 (through Mongoose 9) and Redis. They have
opposite characteristics. MongoDB is durable, transactional on a replica set, queryable
and comparatively slow. Redis is fast, in-memory, finite and — on the managed instance
provided for this deployment — configured with an immutable `volatile-lru` eviction
policy, under which any key with a TTL can be discarded when memory is tight.

The pressure toward putting derived values only in Redis is real: the student dashboard
is the most frequently loaded screen in the product, and recomputing it from MongoDB on
every load is the actual bottleneck.

## Decision

**MongoDB is the authoritative source of truth for every academic fact.** Redis holds
only state that is derived and reconstructible, or short-lived and explicitly
disposable.

Concretely:

1. **No attendance record, assessment result, enrolment, definition, session or
   correction exists only in Redis.** Redis never mirrors a MongoDB collection.
2. **Every cached value is derived and recomputable.** Attendance percentages, standings
   and internal totals are computed by `packages/domain` from MongoDB documents on every
   cache miss; no percentage is ever stored as a MongoDB field either, so a policy change
   cannot leave a stale figure behind.
3. **Redis's role is enumerated and closed**: sessions, temporary verification and reset
   codes, distributed rate limiting, dashboard and summary caches, academic metadata
   caches, short-lived idempotency keys and cache version counters. See
   [0006-redis-responsibilities.md](0006-redis-responsibilities.md).
4. **A Redis flush loses performance and sessions, never academic data.** The one thing
   it would lose irrecoverably — a queued but unexecuted background job — is precisely
   why job state is in MongoDB; see
   [0007-background-job-execution.md](0007-background-job-execution.md).
5. **Reads prefer the primary.** `readPreference: "primary"` is set explicitly, because
   attendance and marks are written and immediately read back, and a stale read would
   produce confusing results in exactly the workflow the product exists for.

## Consequences

### Positive

- **Correctness does not depend on a cache.** A cache bug can produce a stale figure; it
  cannot produce a wrong one, because the arithmetic is always applied to authoritative
  documents.
- **The audit and correction trail is durable.** Attendance corrections and assessment
  revisions survive any cache event, which is what makes them defensible to an
  examination committee.
- **Backups have one target.** MongoDB is the only thing that must be backed up and
  verified. Redis needs no backup: everything in it is either reconstructible or
  disposable.
- **Restores are complete.** Restoring MongoDB restores the system's meaning. Restoring
  Redis is unnecessary.
- **Aggregation is possible.** Questions that no one has designed a screen for — "how
  many students were below 75 % in the odd term of 2025?" — can be answered with a query
  against the facts rather than by adding a counter.
- **Redis becomes replaceable.** Because nothing authoritative lives in it, the Redis
  provider, topology or eviction policy can be changed with a configuration change.

### Negative

- **The database is on the hot path for every cache miss.** With several replicas, the
  worst case for a popular cold key is one load per replica; MongoDB must absorb that.
- **Derived figures cost CPU on every miss.** Attendance summarisation aggregates over
  `attendance_records`, which is the highest-volume collection in the product. The
  index `{ studentUserId: 1, courseOfferingId: 1 }` exists for exactly this query, and
  the TTL is tuned to keep the recomputation rate tolerable.
- **More storage.** Storing derived summaries in Redis (and, for the session's embedded
  `counts`, in MongoDB) costs memory that a derivable-at-read-time design would not.
- **Two stores to operate and reason about.** Connection pooling, eviction policy,
  failure semantics and monitoring double. The compensating benefit is a documented,
  closed list of what Redis is allowed to hold.
- **The `volatile-lru` policy still threatens sessions.** Session records carry a TTL and
  are therefore evictable under memory pressure, which signs a user out. This is an
  accepted, documented risk of using the provided managed Redis rather than a dedicated
  `noeviction` instance — see [0006-redis-responsibilities.md](0006-redis-responsibilities.md).

## Alternatives considered and why rejected

### Redis as the primary store for attendance and marks

Rejected outright. An academic register that can be silently evicted is not a register.
The `volatile-lru` policy means a memory spike could discard a class's attendance, and
there would be no way to reconstruct it. Even with `noeviction`, Redis's durability model
(AOF or RDB) is a weaker fit for an auditable record than a transactional document store,
and the size of the dataset — hundreds of thousands of attendance records per year with
unbounded retention — is a poor fit for an in-memory store.

### A relational database instead of MongoDB

Considered seriously, and rejected on balance rather than on principle. The academic
hierarchy is genuinely relational, and a relational schema would give foreign keys and
`CHECK` constraints that MongoDB lacks. The reasons it was not chosen:

- **The schema is nested, not flat.** Announcement audiences, assessment schemes and
  their components, institutional settings, permission overrides and job payload
  summaries are all naturally document-shaped. In a relational model each becomes one or
  more child tables with joins on the hottest paths.
- **The shape is still moving.** The scheme and policy structures changed several times
  during design. Schema migration in a relational store is a deployment gate; in MongoDB
  it is a data migration that can be run alongside.
- **The team's existing code** — including the archived legacy portal — used MongoDB, so
  the operational knowledge already existed.

The cost of this choice is real and acknowledged: **there are no foreign keys, so
referential integrity is a service responsibility**, and it is enforced by checking
references before writing and by archiving rather than deleting so an existing reference
is never orphaned. Both are recorded as risks in
[../architecture/security-model.md](../architecture/security-model.md) and
[KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).

### A polyglot split: MongoDB for writes, a search or analytics store for reads

Rejected for this release as premature. The read patterns are served by managed compound
indexes, and a second store introduces a consistency problem — an analytics store lags,
so a student could see a percentage that disagrees with the register. If institution-wide
analytics over many years becomes a requirement, a read model fed by change streams is
the natural next step, and the decision record for
[0001](0001-modular-monolith.md) lists it as a concrete extraction signal.

### A materialised percentage stored on `attendance_records` or a summary collection

Rejected, and this is the alternative most likely to be proposed again because it would
remove the aggregation from the read path. It fails for one reason: **a derived value
that is stored can be wrong, and there is no way to tell.** If the attendance policy
changes — a programme moving from 75 % to 70 %, or an institution deciding late arrivals
no longer count — every stored percentage would need recomputing, and any record missed
would silently show a figure computed under a rule that no longer applies. Recomputing
from `attendance_records` means a policy change is a version bump, not a data migration.
