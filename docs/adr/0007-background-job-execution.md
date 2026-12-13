# 0007 — Background job state lives in MongoDB, not the queue transport

## Status

Accepted

## Date

2026-12-13

## Context

Several workloads are genuinely long-running or must be retried rather than fail:
CSV imports above the inline row threshold, large report and export generation, bulk
notification fan-out, attendance shortage scans, cache reconciliation, and scheduled
maintenance.

BullMQ is the obvious choice for this, and it was the initial approach. It requires Redis
to be configured with `maxmemory-policy noeviction`: the queue's own data structures are
not safe to evict, and an evicted job is a job that silently never runs. **The managed
Redis provided for this deployment exposes an immutable `volatile-lru` policy**, which
cannot be changed by configuration. Under it, every key with a TTL is a candidate for
eviction under memory pressure — including a queued job.

The consequence would be a system that silently loses academic work: an import of 800
students is accepted, reports as queued, and never completes, with no error anywhere. A
registrar would have no way to know whether the import happened.

Two constraints also shape the answer:

- **Ordinary attendance and marks submission must stay synchronous.** A faculty member
  standing in a classroom pressing "submit" needs confirmation that the register is
  stored, not a job id.
- **Jobs must be visible to operators.** An administrator must be able to see what is
  queued, what failed, with what error, how many attempts it has had, and retry it.

## Decision

The **authoritative job record is a MongoDB document** in the `jobs` collection. The queue
transport is only a wake-up signal and carries no authority.

| Aspect | Decision |
| --- | --- |
| Authority | The `jobs` document. Losing the transport loses a wake-up, not a job |
| Claim | Atomic `findOneAndUpdate` with a lease: `lockedBy` and `leaseExpiresAt` |
| Attempts | `attempts` and `maxAttempts`, with bounded retries |
| Backoff | Exponential, implemented by setting `runAt` in the future; the claim filter uses `runAt <= now` |
| Progress | `progress` (0–100), updated by the processor |
| Failure | `lastError` (redacted) and `failureCode` |
| Idempotency | Job `_id` plus a natural key with a unique index |
| Visibility | A jobs admin API and `ams_job_queue_depth`, `ams_jobs_processed_total` |
| Wake-up | Redis notification, or an in-process loop when `JOBS_INLINE` is true |
| Which work is a job | CSV imports above `IMPORT_INLINE_ROW_LIMIT` (500), exports above `INLINE_EXPORT_ROW_LIMIT` (5000), bulk notifications, shortage scans, cache reconciliation, maintenance |
| Which work is not | Attendance submission and marks entry — synchronous, because the API must confirm persistence before responding |

Lease mechanics:

1. A worker claims with a filter on `status: "queued"`, `runAt <= now` and an absent or
   expired lease, sorted by `priority` descending then `runAt` ascending, setting
   `status: "running"`, `lockedBy`, `leaseExpiresAt = now + JOBS_LEASE_MS` and
   `startedAt`.
2. The atomic claim means two workers cannot take the same job, even without a shared
   lock.
3. A worker that dies leaves an expired lease; the job returns to the claimable pool and
   another worker retries it.
4. On failure, `attempts` is incremented and `runAt` is pushed forward by an exponential
   backoff. At `maxAttempts` the job becomes `failed` and stops being claimed.
5. `JOBS_LEASE_MS` (default 300 000) must exceed the slowest expected job, so a job that
   is progressing is not stolen mid-run.

## Consequences

### Positive

- **Academic work is not lost to an eviction.** This is the entire reason for the
  decision. A job survives a Redis flush, an eviction, a Redis restart and an eviction
  policy that is not what we would have chosen.
- **Durability matches the data.** The job record lives in the same store as the academic
  records it will write, so an import job and its effects are recovered together, and a
  MongoDB restore restores the queue's history.
- **Operators can see and repair.** The jobs admin API exposes status, attempts,
  progress, redacted error and lease, and supports retry and cancel. With a pure Redis
  queue this information is either invisible or lives in Redis with a TTL.
- **The transport is replaceable.** Because it carries no authority, replacing the
  wake-up mechanism — an in-process timer today, BullMQ or a message broker later — is not
  a migration.
- **No new dependency, and no second queue to operate.** `JOBS_INLINE` even allows a
  single-container deployment to process jobs in the API process.
- **Idempotency is explicit.** Job `_id` plus a natural key means a duplicate enqueue
  cannot create duplicate work.

### Negative

- **Polling instead of push.** With `JOBS_INLINE` or a polling worker, a new job waits up
  to `JOBS_POLL_INTERVAL_MS` (default 2 000) before it is claimed. For imports and reports
  this is imperceptible; for anything that needed sub-second dispatch it would not be.
- **MongoDB takes the queue's write load.** Every claim, progress update and completion is
  a document write on the same database that serves requests. A high job throughput would
  compete with the request path, which is why the `jobs` collection has a dedicated claim
  index and progress updates are bounded.
- **Lease tuning is a real operational parameter.** Too short and a long job is stolen and
  double-executed; too long and a crash leaves a job stalled for the lease duration.
  `JOBS_LEASE_MS` must exceed the slowest expected job, and a job that legitimately runs
  longer must renew its lease or be structured to finish.
- **Crash-safety depends on the handler being idempotent.** A job interrupted between a
  partial write and its completion will be retried. Handlers must be written so a retry is
  safe — which is the same requirement any durable queue imposes, but here it is
  unavoidable because a lease expiry is indistinguishable from a failure.
- **At-least-once, not exactly-once.** The natural key prevents duplicate *jobs*; it does
  not make a handler's side effects exactly-once. Notification fan-out in particular must
  be idempotent by design (the `dedupeKey` on a notification intent exists for this).
- **Bulk `findOneAndUpdate` polling is less efficient than a real queue's blocking pop.**
  At a modest job rate this is irrelevant; at a high rate it would become a reason to
  revisit the decision.
- **A stalled worker is invisible without the metric.** `workerLastSeenAt` and
  `ams_job_queue_depth` exist for this reason; an alert must be configured on them,
  because nothing else would notice.

## Alternatives considered and why rejected

### BullMQ on the provided Redis

Rejected on a specific, verifiable technical incompatibility: BullMQ requires
`maxmemory-policy noeviction`, and the provided managed Redis exposes an immutable
`volatile-lru` policy. Under `volatile-lru`, a queued job can be evicted and silently
lost. The failure is silent — no error, no dead-letter entry — which is unacceptable for
an import that a registrar believes has been accepted.

**BullMQ remains the documented drop-in replacement** if a dedicated `noeviction` Redis
is provisioned. Because the transport carries no authority, that change would be confined
to the claim and dispatch mechanism; the `jobs` documents, the admin API and the metrics
would remain.

### BullMQ on a second, dedicated `noeviction` Redis

Rejected for this release as extra infrastructure for a problem that a MongoDB collection
already solves. It is the second-best answer and would become the best answer if job
throughput grew to the point where MongoDB polling became the bottleneck.

### A Redis `LIST` or `ZSET` as the queue with MongoDB for state

Rejected because it splits authority. The queue would still be able to lose a job, and the
system would have two places to look when a job did not run. If the job must not be lost,
the lossy store cannot be in the critical path at all.

### Running everything synchronously, with no jobs

Rejected. A CSV import of 20 000 students cannot complete inside a 30-second request
timeout, and an export long enough to time out an HTTP request is worse than a job the
user can track. Bulk notification fan-out can involve thousands of writes and an external
provider.

### Storing jobs in Redis without a lease, relying on the process not to crash

Rejected. Process death is not an exceptional condition in a container deployment: a
rolling restart, an OOM kill or a node drain all terminate a worker. Without a lease, a
job taken by a dead worker is stuck forever with no way to tell it apart from a running
one.

### An external message broker — RabbitMQ, Kafka, SQS

Rejected as a new piece of infrastructure to operate, monitor, secure and back up, for a
job rate measured in tens per day. It would also be a second source of truth for job
state unless the same lease pattern were reimplemented on top of it, at which point the
broker is only the wake-up signal — which is exactly what Redis already provides here.

### MongoDB change streams as the dispatch mechanism

Considered and rejected for this release, though it is attractive: it would remove polling
entirely and dispatch a job the moment it is inserted. It requires the deployment to be a
replica set (which it is) and adds a persistent server-side cursor and a resume-token
story to operate. The polling interval is two seconds, which is adequate for every job
type in the product. A change-stream dispatcher is the natural upgrade if dispatch latency
ever matters, and it would not change the durability model, because the record is already
in MongoDB.
