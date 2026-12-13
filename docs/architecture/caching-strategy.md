# Caching Strategy

**Status: verified** against `apps/api/src/infra/cache/cache.ts`,
`apps/api/src/infra/cache/domains.ts`, `apps/api/src/infra/cache/store.ts`,
`apps/api/src/infra/cache/redis-store.ts` and `apps/api/src/config/env.ts`. The
invalidation matrix in section 6 is derived from those mechanisms and from the mutation
contracts; the specific `InvalidationPlan` each service returns is **design intent**,
because the services could not be found in the repository.

## 1. The rule that governs everything

**MongoDB is the authoritative store. Redis is a cache and a coordination layer, and
nothing more.**

Consequences, each of which is a design constraint rather than an aspiration:

1. Redis never holds an attendance record, a mark or any other academic fact
   exclusively. Every cached value is a **derived** value that can be recomputed.
2. Every derived figure is recomputed from MongoDB by the same pure functions in
   `packages/domain`, so a cache miss and a cache hit cannot produce different
   arithmetic.
3. Redis is never used to mirror a MongoDB collection. There is no "attendance cache"
   that must be kept in step with the collection; there are caches of specific query
   results, each with a TTL and a version.
4. Losing Redis in its entirety loses performance, sessions and rate limiting — not
   academic data. The one thing it does lose irrecoverably is in-flight job
   *notifications*, which is precisely why job state lives in MongoDB instead; see
   [adr/0007-background-job-execution.md](../adr/0007-background-job-execution.md).

## 2. Store decision matrix

Every use case below is a real workload in this product. "Frequency" is the read or
write rate relative to the product's hottest path.

| Use case | Durability need | Consistency need | Latency need | Frequency | Memory footprint | Operational complexity | **Chosen store** |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Attendance records | **Absolute** — an institutional register | Strong; a just-submitted roster must read back correctly | Moderate | High write | Large and permanent | — | **MongoDB** |
| Assessment results | **Absolute** — shown to students, corrected by revision | Strong, with publication re-checked at read | Moderate | Moderate | Large and permanent | — | **MongoDB** |
| Audit log | **Absolute** — the record of what happened | Append-only, ordered by time | Low write priority | High write | Grows fastest | — | **MongoDB** |
| Student dashboard payload | Recomputable | Eventual, with revalidation for publication | **High** — the most-loaded screen | Very high read | Small, short-lived | Low | **Redis** (TTL 180 s) |
| Faculty dashboard payload | Recomputable | Eventual | **High** | High read | Small, short-lived | Low | **Redis** (TTL 120 s) |
| Attendance summary per student | Recomputable | Eventual | High | High read | Small | Low | **Redis** (TTL 240 s) |
| Academic metadata (`structure` tree) | Recomputable | Eventual | Moderate | High read | Small, changes rarely | Low | **Redis** (TTL 1200 s) |
| Notification unread count | Recomputable from MongoDB | Eventual | High — read on every page load | Very high read | Tiny | Low | **Redis** (TTL 60 s) |
| Session record | **High** — losing it signs every user out | Strong; validated on every request | **Very high** | Every authenticated request | Small, bounded by concurrent users | **High must-fail-closed** | **Redis**, fail closed |
| Rate-limit counters | None — losing them resets a window | Approximate is acceptable | High | Every request | Tiny | Medium | **Redis**, with per-instance fallback |
| Password reset token | High, but short-lived | Strong; single use | Low | Rare | Tiny | Low | **MongoDB** (only the SHA-256 digest) |
| CSRF secret | Tied to the session | Strong | Very high | Every request | Tiny | — | **Redis**, inside the session record |
| Idempotency record | None — a double-apply is prevented by unique indexes | Optimistic | Moderate | Per mutation | Small, TTL-bounded | Low | **Redis** (see §8) |
| Background job record | **Absolute** — academic work must not be lost | Strong, atomic claim | Low | Low | Moderate | Medium | **MongoDB** (see ADR 0007) |
| Job wake-up signal | None — the record is authoritative | None | Low | Low | Tiny | Low | **Redis or in-process** |
| CSV import staging | High until commit | Strong | Low | Rare | Moderate | Low | **MongoDB** (`import_batches`) |
| Cache version counters | None — a lost counter resets to 0 and repopulates | Eventual | Very high | Every cached read | Tiny | Low | **Redis** |

### Why a workload is on the Redis side

Three conditions must all hold: the value is **derived** (recomputable from MongoDB),
**short-lived** (a TTL is acceptable), and **hot** (recomputing it on every request is
the actual bottleneck). A use case that fails any one condition goes to MongoDB.

- A value that is not derived (a session, a job) must be durable, so it goes to
  MongoDB — or, where losing it is merely inconvenient (a session, a rate-limit
  counter), to Redis with explicitly documented failure semantics.
- A value that is not short-lived will accumulate; Redis is a bounded-memory store and
  the deployment's eviction policy is not under our control (see §9).
- A value that is not hot does not justify the operational complexity of a second
  store, the cache-invalidation surface, or the class of bug where a stale value is
  served. Dashboards are cached because they are loaded constantly by every user;
  reports, imports and audit queries are not cached at all.

## 3. Versioned key layout

Invalidation is an `INCR` on a version counter, never a wildcard delete. `KEYS`/`SCAN`
on a shared keyspace blocks Redis for every other client, and the old keys disappear on
their own when their TTL expires.

```
{ams:c:<group>}:gen                              group version counter
{ams:c:<group>}:dv:<domain>                      domain version counter
{ams:c:<group>}:g<gen>:d<domain>:v<ver>:<parts>  cached JSON value
```

| Element | Meaning |
| --- | --- |
| `{...}` | A Redis **hash tag**. Everything between the braces hashes to one slot, so a group's version keys and value keys share a slot on Redis Cluster and stay mutually consistent. |
| `ams` | `REDIS_KEY_PREFIX`, configurable |
| `c` | Cache namespace, so a cache key can never collide with `sess`, `rl` or `idem` |
| `<group>` | A coarse invalidation scope, e.g. `attendance` |
| `gen` | The group version counter; a bump invalidates every value in the group |
| `dv` | Domain version counter, suffixed with the URI-encoded domain |
| `g<gen>` / `v<ver>` | The versions read at request time; both are embedded so an old key becomes unreachable rather than being deleted |
| `<parts>` | Extra discriminators such as a term id or a page number, URI-encoded and joined with `:` |

Details verified in `apps/api/src/infra/cache/cache.ts`:

- `groupVersionKey`, `domainVersionKey` and `valueKey` are the only key constructors,
  so the layout cannot drift between writers and readers.
- A missing version counter reads as `"0"` (`VERSION_FALLBACK`), so a cold Redis
  behaves exactly like a freshly-bumped one: the first read is a miss.
- Domain names and parts are `encodeURIComponent`-encoded, so a domain containing `:`
  (as every domain does — `summary:student:<id>`) cannot be confused with the parts
  separator.
- The read path is one `MGET` for both version counters, then one `GET` for the value.
  That is two round trips on a hit, not three.

`keyPreview` produces `{ams:c:<group>}:g*:d<domain>:v*` for documentation and
tooling; it is never used to delete.

### 3.1 Why two levels

| Level | Bumped when | Example | Blast radius |
| --- | --- | --- | --- |
| Group | A change affects every cached entry in the scope | The institution attendance policy is edited | Every attendance-derived key |
| Domain | One entity changes — the common case | Student X's attendance is submitted | Only that student's summary, history and dashboard |

Without the group level, a policy edit would require enumerating every affected domain
(one per student), which is the wildcard invalidation the design is avoiding. Without
the domain level, every attendance submission would flush the whole group, destroying
the hit ratio for no reason. Both levels are needed, and the domain bump is the one that
happens on the hot path.

## 4. Cache groups

Verified from `CACHE_GROUPS` in `apps/api/src/infra/cache/domains.ts`. Exactly nine,
and the list is deliberately closed: a group that is not here cannot be invalidated.

| Group constant | Value | Contains |
| --- | --- | --- |
| `academicStructure` | `structure` | Departments, programmes, years, terms, batches, sections, and the assembled structure tree |
| `attendance` | `attendance` | Attendance summaries, per-student history, per-offering session lists, per-offering reports, shortage scans |
| `assessments` | `assessments` | Marks grids, per-offering assessment lists, per-offering assessment reports, student assessment views |
| `announcements` | `announcements` | Announcement lists and audience resolution |
| `notifications` | `notifications` | Unread counts |
| `dashboards` | `dashboards` | Student, faculty and administrator dashboard payloads |
| `reports` | `reports` | Expensive report payloads |
| `settings` | `settings` | Institutional settings, attendance policies, assessment schemes |
| `users` | `users` | Session-derived and roster-derived user data |

## 5. Cache domains

Verified from `apps/api/src/infra/cache/domains.ts`.

### Attendance

| Domain | Invoked as | Cached value |
| --- | --- | --- |
| `summary:student:<id>` | `attendanceDomains.summaryForStudent` | One student's overall and per-subject attendance summary |
| `history:student:<id>` | `historyForStudent` | One student's attendance history |
| `sessions:offering:<id>` | `sessionsForOffering` | The session list for an offering |
| `report:offering:<id>` | `reportForOffering` | The course attendance report |
| `shortage:<scopeKey>` | `shortageScan` | A shortage scan for a scope |

### Assessments

| Domain | Invoked as | Cached value |
| --- | --- | --- |
| `student:<id>` | `studentView` | One student's published results and internal totals |
| `grid:<assessmentId>` | `gridForAssessment` | The marks grid for one assessment (faculty-facing only) |
| `list:offering:<id>` | `listForOffering` | The assessment list for an offering |
| `report:offering:<id>` | `reportForOffering` | The course assessment report |

### Dashboards, users, notifications, structure, settings

| Domain | Invoked as | Cached value |
| --- | --- | --- |
| `student:<id>` | `dashboardDomains.student` | The student dashboard payload |
| `faculty:<id>` | `dashboardDomains.faculty` | The faculty dashboard payload |
| `administrator` | `dashboardDomains.administrator` | The administrator dashboard payload (a single shared domain) |
| `session:<id>` | `userDomains.session` | Session-derived user data |
| `permissions:<id>` | `userDomains.permissions` | A resolved permission set |
| `roster:<offeringId>` | `userDomains.roster` | An offering roster |
| `unread:<id>` | `notificationDomains.unreadForUser` | The unread notification count |
| `tree` | `structureDomains.tree` | The whole academic structure tree |
| `departments`, `programmes`, `terms` | as named | Individual structure lists |
| `institutional` | `settingsDomains.institutional` | Institutional settings |
| `attendance-policies` | `settingsDomains.attendancePolicies` | Scoped attendance policies |
| `assessment-schemes` | `settingsDomains.assessmentSchemes` | Scoped assessment schemes |

**A domain must identify the entity it describes, not the request.** `student:<id>` is
correct; `student:<id>:page:2` would be a domain per page and would defeat the group
version. Pagination and filters belong in `parts`, which is embedded in the value key
and therefore invalidated by the same version bump.

## 6. Invalidation matrix

Each mutation declares an `InvalidationPlan` next to the write, rather than a service
remembering to call the right helper. The plan is applied **after** MongoDB has
committed.

| Mutation | Groups | Domains | Why |
| --- | --- | --- | --- |
| Create / edit / cancel an attendance session | — | `attendance: sessions:offering:<offeringId>`, `attendance: summary:student:<id>` for each enrolled student, `dashboards: faculty:<markerId>`, `dashboards: student:<id>` | The session list changes, every enrolled student's tally changes, and both dashboards summarise it |
| Save a draft roster | — | none | A draft does not contribute to any student-visible figure. Invalidating on a draft would destroy the hit ratio while a faculty member edits |
| **Submit** a roster | — | as above | Submission is the transition that makes the records authoritative |
| Correct one attendance record | — | `attendance: summary:student:<id>`, `attendance: history:student:<id>`, `dashboards: student:<id>`, `attendance: report:offering:<offeringId>` | One student's figures and the course report change |
| Delete / drop an enrolment | — | `users: roster:<offeringId>`, `attendance: report:offering:<offeringId>` | The roster shrinks; historical records are retained |
| Create / edit an assessment definition | — | `assessments: list:offering:<offeringId>`, `assessments: grid:<assessmentId>` | The list and the grid change; nothing is student-visible |
| Save marks (draft or submit) | — | `assessments: grid:<assessmentId>`, `assessments: list:offering:<offeringId>`, `assessments: report:offering:<offeringId>`, `dashboards: faculty:<id>` | The grid, the definition's completion summary and the faculty dashboard change. **No student domain is touched, because nothing is published** |
| **Publish** an assessment | `assessments` (group) | `assessments: student:<id>` for each enrolled student, `dashboards: student:<id>` for each | Publication changes visibility for every student at once, so the group bump is the honest blast radius. The per-student domains are bumped as well so the precise entries are reclaimed early |
| **Withdraw** a publication | `assessments` (group) | as above | As above; additionally, the read-time revalidation discards any value that survives |
| Correct a published mark | `assessments` (group) | `assessments: student:<id>`, `dashboards: student:<id>`, `assessments: report:offering:<id>` | One student's visible mark changed, but it was visible, so the group bump also refreshes aggregates that included it |
| Edit an attendance policy | `attendance` (group), `settings` (group) | `settings: attendance-policies` | The requirement changed for every offering in scope, so every derived attendance figure is potentially wrong |
| Edit an assessment scheme | `assessments` (group), `settings` (group) | `settings: assessment-schemes` | Every internal total in scope is potentially wrong |
| Edit institutional settings | `settings` (group) | `settings: institutional` | Session timeouts and the shortage message are read through this cache |
| Create / archive any structure record | `structure` (group) | `structure: tree` | Structural records change rarely and are read as a whole tree |
| Create / edit / archive a course offering | `structure` (group) | — | The offering list is assembled from structure data |
| Create / end a faculty assignment | — | `users: roster:<offeringId>`, `dashboards: faculty:<facultyUserId>`, `attendance: report:offering:<offeringId>` | The instructor list and the faculty dashboard change |
| Enrol students in bulk | — | `users: roster:<offeringId>`, `attendance: report:offering:<offeringId>` | The roster changed |
| Publish / archive an announcement | `announcements` (group) | `dashboards: student` and `faculty` domains as applicable | Dashboards embed announcements |
| Deliver notifications | — | `notifications: unread:<userId>` | Only the memoised count |
| Change an account's roles, permissions or status | — | `users: permissions:<userId>`, `users: session:<userId>` | The resolved set changed |
| Reset a password or change a role | — | `users: session:<userId>` | Sessions are invalidated through `tokenVersion`; the cache entry must not outlive them |
| Commit a CSV import | `structure` (group) if structure changed, `users` (group) | `users: permissions:<userId>` per created account | An import can create accounts, enrolments and assignments at once |
| Administrator cache purge | all | all | The bounded `purgeAll` path — see §7 |
| Back-office data repair | any | any | A repair script must bump the groups it touched; there is no automatic detection |

Two rules about this matrix:

1. **A draft write invalidates nothing.** Saving a draft roster or a draft marks grid is
   the overwhelmingly common faculty action, and neither changes a student-visible
   figure. Invalidating on draft would flush a cache on every keystroke batch and
   destroy the hit ratio for no correctness benefit.
2. **Publication is the only event with a group-sized blast radius on the hot path.**
   That is deliberate: it is a rare, explicit, confirmed action, and a group bump is
   cheaper and more obviously correct than enumerating thousands of student domains.

## 7. Administrative purge

Wildcard deletion exists **only** as an administrative escape hatch:

```
purgeAll(maxKeys = 10_000)
  → store.deleteByPrefix("{ams:c:...}c:", maxKeys)  // SCAN-based, COUNT 250
```

Verified properties:

- `SCAN`, never `KEYS`. `KEYS` blocks the server for the duration of a full keyspace
  walk.
- The cursor count (250) and the total key budget (10 000) are both bounded, so a purge
  cannot hold Redis for an unbounded time.
- The removed count is returned, so a caller can tell "nothing to purge" from "budget
  exhausted".
- Hitting the budget is reported as a warning, not a silent truncation.

`purgeAll` is exposed for administrative tooling. Nothing on the request path calls it.

## 8. TTLs, jitter and stampedes

### 8.1 TTL table

Verified defaults in `apps/api/src/config/env.ts`. Every one is configurable.

| Environment variable | Default | Bounds | Applies to |
| --- | --- | --- | --- |
| `CACHE_DASHBOARD_STUDENT_TTL_SECONDS` | 180 | 30 – 3600 | Student dashboard payload |
| `CACHE_DASHBOARD_FACULTY_TTL_SECONDS` | 120 | 30 – 3600 | Faculty dashboard payload |
| `CACHE_ATTENDANCE_SUMMARY_TTL_SECONDS` | 240 | 30 – 3600 | Attendance summaries |
| `CACHE_ACADEMIC_METADATA_TTL_SECONDS` | 1200 | 60 – 86 400 | Academic structure, policies, schemes |
| `CACHE_NOTIFICATION_COUNT_TTL_SECONDS` | 60 | 10 – 600 | Unread notification count |
| `CACHE_TTL_JITTER_RATIO` | 0.1 | 0 – 0.5 | ±10 % applied to every TTL |
| `CACHE_ENABLED` | true | — | Master switch; when false every read goes to the origin |

Why these values:

- **The student dashboard is the most-loaded screen**, so it gets the longest dashboard
  TTL that a student will not notice: three minutes. The dashboard carries an explicit
  `cached` flag, and the client can show "updated N minutes ago", so a stale dashboard is
  honest rather than surprising.
- **The faculty dashboard is shorter (120 s)** because it drives action — pending
  rosters, draft assessments. A faculty member who just submitted a roster must see it
  leave the pending list.
- **Academic metadata is long (1200 s = 20 minutes)** because structural records change
  rarely and a 20-minute delay in a new section appearing is acceptable. Combined with
  the `structure` group bump on every structural mutation, the long TTL is a ceiling,
  not a promise of staleness.
- **The notification count is very short (60 s)** because it is tiny and read on every
  page load; a minute of staleness on an unread badge is imperceptible, and the count is
  safe to recompute from MongoDB.
- **No TTL exceeds an hour.** A longer TTL would not improve the hit ratio meaningfully
  at these access patterns and would increase the window in which a missed invalidation
  is visible.

### 8.2 Jitter

```
ttlWithJitter(ttl) = max(1, round(ttl + (random() × 2 − 1) × ttl × jitterRatio))
```

With the default ratio of 0.1, a 180-second TTL becomes 162–198 seconds. Without jitter,
every dashboard cached at the same moment — for example by a class of students opening
the portal when a lecture ends — expires at the same moment, producing a synchronised
stampede against MongoDB. Jitter spreads the expiry over a window so the reloads are
staggered. The `random` function is injectable, so the behaviour is deterministic in
tests.

### 8.3 Stampede collapse

```
inFlight: Map<logicalKey, Promise<T>>
```

Two concurrent requests for the same cold key share one loader invocation. The second
waiter is counted in `loaderInFlightCollapsed` and receives the first request's result.

**A distributed lock is deliberately not used.** With N API replicas the worst case is N
redundant loads — one per replica — which costs far less than the operational complexity
of a Redis lock: lock expiry tuning, lock-holder crash recovery, and the class of bug
where a stuck lock makes a key permanently uncacheable. The single-flight map is a
per-process optimisation, and it is documented as such.

The map is keyed by the **logical** key (including version numbers), so a version bump
produces a new key and therefore a new loader rather than joining a stale in-flight
load.

### 8.4 The invalidation race, and `revalidate`

The read path is: read the version counters → read the value. A writer may commit and
bump a version **between** those two steps, so the reader can serve a value that was
already invalidated. The race is unavoidable without a lock and is handled by treating
it differently according to what the value is:

| Value | Race handling | Justification |
| --- | --- | --- |
| Derived dashboards, summaries, reports, lists | **Accepted.** One stale read is harmless. | The value is a rounded view of data that is itself changing; being one mutation behind is not a correctness failure. |
| Anything whose visibility depends on a separate record — above all published assessment results | **`revalidate(cached)` re-checks the underlying state and forces a reload when it no longer holds.** A failed revalidation increments `revalidationsFailed` and logs at debug. | A withdrawn mark served from a warm cache is an academic-integrity failure, not a cosmetic delay. This is the one case where the race cannot be accepted. |

`getOrLoad` accepts two further guards:

- **`revalidate`** — returns `false` to discard the entry.
- **`cacheable`** — returns `false` to prevent a value from being stored at all. Used so
  partial data, permission-filtered data and credential material never enter the cache.

### 8.5 Cache security

| Rule | Implementation |
| --- | --- |
| Keys are namespaced | The `c` namespace, separate from `sess`, `rl` and `idem` |
| Keys are isolated per user and resource | Domains carry the user or offering id; the group is a scope, not a tenant |
| Authorisation is re-verified on **every** read before a cached value is returned | The guards run before `getOrLoad`; the cache is never an authorisation bypass |
| Unpublished assessment results are never written under a student-visible key | Student views load with `includeUnpublished: false`, and `cacheable` guards the write |
| Credential material is never cached | No password hash, token, session record or CSRF secret enters the JSON cache |
| A cache entry never contains another user's data | Every domain is entity-scoped; a shared domain (`dashboards: administrator`) contains only institution-level aggregates, never per-student rows |

## 9. Degraded-mode behaviour matrix

| Redis state | Cached reads | Sessions | Rate limiting | Idempotency | Job wake-up |
| --- | --- | --- | --- | --- | --- |
| Healthy | Served from cache | Normal | Distributed | Enforced | Redis or in-process |
| Unreachable | **Fall through to MongoDB**, `degraded: true` in the response meta, `degradedReads` incremented, logged at debug | **Fail closed: 503 `DEPENDENCY_UNAVAILABLE`** | **Per-instance counters**, `X-RateLimit-Degraded: per-instance`, counted in `ams_rate_limit_degraded_total`, logged at warn. If the fallback also fails, requests are refused | **Skipped.** The request proceeds without replay protection; the database's unique indexes remain authoritative | Falls back to polling MongoDB |
| Unreachable during a write | The write commits; the version bump is **skipped** and logged at warn | as above | as above | as above | as above |
| Store reachable but a command times out | `withTimeout` rejects; the read falls back to the origin and is marked degraded | as above | as above | as above | as above |
| Store faulted mid-request (raise) | The read falls back to the origin, `errors` incremented and logged at warn | as above | as above | as above | as above |
| `CACHE_ENABLED=false` | Every read goes to the origin; `degraded` is **false** because this is configured, not a failure | unaffected | unaffected | unaffected | unaffected |

Three points deserve emphasis:

1. **A failed invalidation never fails the request.** The academic write has already
   committed; refusing to return success because a cache bump failed would be worse than
   serving one stale dashboard. Failures are counted, logged at error, and picked up by
   the `cache_reconciliation` job.
2. **Authentication fails closed, without exception.** An outage must never widen
   access. There is no "Redis is down so treat everyone as anonymous" path and no
   "trust the cookie" fallback: the session record is the credential.
3. **`degraded` in the response is part of the contract.** Nothing silently pretends the
   cache worked. `SessionResponse.degraded` and the dashboard `cached`/`degraded` flags
   let the client show a freshness indicator instead of asserting data is current.

## 10. Cache statistics

`CacheService.stats()` returns counters used by the metrics endpoint and by
`cache_reconciliation`:

| Counter | Meaning |
| --- | --- |
| `hits` | Values served from cache |
| `misses` | Logical-key misses |
| `sets` | Values written |
| `invalidations` | Version counters incremented (plus keys removed by an administrative purge) |
| `errors` | Cache operation failures |
| `degradedReads` | Reads served directly from MongoDB because Redis was unavailable |
| `revalidationsFailed` | Cached values discarded by `revalidate` — the counter that proves the publication guard is doing work |
| `loaderInFlightCollapsed` | Concurrent misses collapsed by single-flight |

`hits`, `misses`, `errors` and `degradedReads` are exported as `ams_cache_hits_total`,
`ams_cache_misses_total`, `ams_cache_errors_total` and
`ams_cache_degraded_reads_total`. See [observability.md](observability.md).

## 11. Operating the cache

| Situation | Action |
| --- | --- |
| Hit ratio collapsed | Check `ams_cache_hits_total` against `ams_cache_misses_total`. The usual causes are a mutation loop that bumps a version on every request, a TTL configured to seconds, a deploy that restarted every replica at once, or Redis evicting keys. See [runbook.md](../operations/runbook.md). |
| A stale value is being served | Confirm it is not the accepted dashboard race by checking whether `revalidationsFailed` is moving. Then find the mutation that should have bumped a version and did not — the bug is a missing `InvalidationPlan`, not a cache fault. |
| Correctness emergency | `purgeAll()` removes up to 10 000 keys under the prefix. This is a blunt instrument: it destroys the hit ratio and does not fix the missing invalidation. |
| Every value is stale after a deploy | Deploys do not flush the cache. If a deploy changed a serialised shape, the old entries are still valid JSON and will deserialise into the old shape. **Bump the group version on deploy** when a DTO shape changes, or use `purgeAll` for a breaking change. This is not automated and is an accepted gap. |
| Memory growth in Redis | Every value key has a TTL, so the growth is bounded by TTL × write rate. Growth therefore means a TTL is missing (a bug in a `set` call that omitted `ttlSeconds`) or version counters are accumulating — version keys are `INCR`-ed and **have no TTL**, so a group that is bumped constantly leaves one key, not many. Investigate with `INFO memory` and `--bigkeys` before increasing the instance size. |
| Eviction under memory pressure | The deployment's managed Redis exposes an immutable `volatile-lru` policy. Only keys with a TTL are evictable — cache values and rate-limit counters are, session records are (they carry a TTL too). **A session can therefore be evicted under memory pressure, signing a user out.** This is why session TTL and memory headroom matter, and why job state is not in Redis. See [KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md) and [adr/0006-redis-responsibilities.md](../adr/0006-redis-responsibilities.md). |
