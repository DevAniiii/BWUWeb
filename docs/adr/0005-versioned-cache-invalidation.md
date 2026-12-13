# 0005 — Versioned cache keys rather than wildcard invalidation

## Status

Accepted

## Date

2026-12-13

## Context

The product caches derived read payloads in Redis: dashboards, attendance summaries,
marks grids, academic metadata and unread counts. Every one of them must be invalidated
when the underlying data changes, and changes arrive constantly — a roster submission
touches every enrolled student's attendance summary, and publishing an assessment makes
every enrolled student's results visible at once.

The straightforward invalidation strategy is to key entries by their content (for example
`ams:cache:attendance:summary:student:<id>`) and delete the affected keys on a change.
That works until a single change affects thousands of keys. Publishing an assessment for a
200-student offering would require deleting 200 dashboard entries, 200 assessment
entries and every aggregate that included them. Discovering those keys requires either
maintaining a reverse index from entity to cache key — a second source of truth that can
drift — or a wildcard scan.

Redis offers `KEYS` and `SCAN` for pattern deletion. `KEYS` is `O(N)` over the whole
keyspace and blocks the server for the duration, which on a shared instance takes down
every other client. `SCAN` is incremental but still walks the keyspace, and it is not
guaranteed to return a key that was present for the whole scan.

The cache key layout in `apps/api/src/infra/cache/cache.ts` and the group and domain
catalogue in `domains.ts` implement the decision below and are verified in the repository.

## Decision

Invalidate by **incrementing a version counter**, never by deleting keys.

```
{ams:c:<group>}:gen                                group version counter
{ams:c:<group>}:dv:<domain>                         domain version counter
{ams:c:<group>}:g<gen>:d<domain>:v<ver>:<parts>     cached value
```

The read path is: read both version counters with one `MGET`, construct the value key
from them, read the value. The write path is: commit to MongoDB, then `INCR` the counters
the mutation declared.

- **Two levels.** A **group** bump invalidates every value in a scope (for example when
  the institution attendance policy changes). A **domain** bump invalidates one entity's
  values (for example one student's summary). The domain bump is the common case and
  touches only what is genuinely stale.
- **Old keys are not deleted.** They become unreachable because the version no longer
  matches, and they disappear when their TTL expires. No key is ever looked up by pattern
  on the request path.
- **A missing counter reads as `"0"`**, so a cold Redis behaves exactly like a
  freshly-bumped one.
- **A hash tag is embedded in every key** (`{ams:c:<group>}`), so a group's version keys
  and value keys hash to the same Redis Cluster slot and stay mutually consistent if the
  deployment adopts a cluster.
- **Wildcard deletion exists only as an administrative purge**, using a bounded `SCAN`
  capped at 10 000 keys, and returns how many keys it removed so the caller can tell
  "nothing to purge" from "budget exhausted".
- **Invalidations are declared next to the mutation** as an `InvalidationPlan`, rather
  than a service remembering to call the right helper.

## Consequences

### Positive

- **Invalidation is `O(1)` and atomic.** An `INCR` does not depend on the size of the
  affected set. Publishing an assessment for 2 000 students costs the same as publishing
  for one.
- **Redis is never blocked by application traffic.** No `KEYS`, no unbounded `SCAN`, no
  long-running delete on the request path.
- **The blast radius is explicit.** A mutation states whether it invalidates a domain or
  a whole group, so an over-broad invalidation is visible in review rather than inferred
  from a deletion helper.
- **A missed deletion is self-healing.** Even if a bump is lost because Redis was
  unavailable, the value expires by TTL and the next read repopulates it.
- **No reverse index.** There is no mapping from entity to cache key that could drift
  from reality.
- **Cluster-safe.** The hash tag means a group's counters and values are never split
  across slots, which is what makes the design survive a future cluster migration
  unchanged.

### Negative

- **Stale keys consume memory until they expire.** A version bump leaves the old keys
  behind. This is bounded by TTL × write rate, and it is the price of an `O(1)`
  invalidation. Under an eviction policy that discards keys with a TTL, they are also the
  first thing evicted, which is the correct priority.
- **A version counter is a global point of contention for its scope.** Every read of a
  hot group reads the same counter key, and every invalidation increments it. These are
  single-key operations, so they are fast, but they are not shardable within a slot.
- **Version counters have no TTL.** A group that is bumped constantly leaves one
  permanently-present key. That is one key per group, not per value, so the growth is
  bounded — but it means Redis is never entirely empty of cache state.
- **The invalidation race is real.** Between reading the version counters and reading the
  value, a writer may commit and bump. A stale value can therefore be served once. For
  derived dashboards this is accepted. For anything whose visibility depends on a separate
  record — above all published assessment results — the read supplies a `revalidate`
  callback that re-checks the underlying state and forces a reload when it no longer
  holds. This is a correctness mechanism, not an optimisation, and it is why an
  unpublished mark cannot leak from a warm cache.
- **A deploy that changes a serialised shape leaves well-formed stale JSON.** Deploys do
  not flush the cache. A changed response shape needs a group version bump or an
  administrative purge; this is not automated and is recorded as an accepted gap.
- **Debuggability is slightly worse.** A missing key is not the same as an invalidated
  key. An operator must reconstruct the value key from the current versions to see
  whether an entry exists, which is why `keyPreview` exists as a tooling helper.

## Alternatives considered and why rejected

### Content-keyed entries with targeted deletion

Rejected. It is correct for a change that touches one key and unworkable for one that
touches thousands. Publishing an assessment is exactly that case, and it is a core
workflow rather than an edge case. It also requires a reverse index from entity to cache
keys, which is a second source of truth that nothing keeps correct.

### Wildcard deletion with `SCAN` on every mutation

Rejected. `SCAN` walks the keyspace — it is `O(N)` in the number of keys, not in the
number of matches — and it is not guaranteed to return a key present throughout the scan,
so a concurrent write can leave a stale entry behind and the operator would never know.
It also has to be repeated for each affected domain, so a policy change affecting one
domain per student becomes one scan per student.

### `KEYS` with a pattern

Rejected unambiguously. `KEYS` blocks the Redis server for the duration of a full keyspace
walk. On a shared instance this is an outage caused by an application request, which is
the worst possible failure shape.

### Redis keyspace notifications to drive invalidation

Rejected. Notifications are fire-and-forget; a subscriber that is briefly disconnected
misses them permanently, leaving stale entries with no indication that anything was
missed. They also introduce a second consumer of the Redis connection and a pub/sub
dependency for a mechanism whose failure is silent.

### Short TTLs as the only invalidation strategy

Rejected, though it is used as a safety net. With a TTL of a few seconds, staleness is
bounded but the hit ratio collapses, and the whole point of the cache is to keep
recomputation off MongoDB. It also cannot express "invalidate now" — a faculty member who
has just submitted a roster must see it leave the pending list, not in thirty seconds.

### A distributed lock around cache population

Rejected for stampede control in favour of an in-process single-flight map. The worst case
with N replicas is N redundant loads. A Redis lock would add lock expiry tuning,
lock-holder crash recovery, and a class of bug where a stuck lock makes a key permanently
uncacheable — for a saving measured in single-digit redundant loads. See
[../architecture/caching-strategy.md](../architecture/caching-strategy.md).

### A Redis `SET` per group holding the member keys

Rejected. It is the reverse index again, with the same drift risk, and a group can hold
tens of thousands of members whose only purpose is to be deleted.
