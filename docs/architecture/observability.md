# Observability

**Status:** the log configuration, redaction list, metric catalogue and request
correlation are **verified** against `apps/api/src/infra/logger.ts`,
`apps/api/src/infra/metrics.ts` and `apps/api/src/infra/http/request-context.ts`. The
`GET /metrics`, `GET /health` and `GET /health/ready` **routes** are **design intent** —
the registry and gauges exist, but the routers could not be found in the repository.
Alerting thresholds in section 5 are recommendations, not configured rules.

## 1. Logging

Structured JSON via Pino, with request correlation. Every line is a single JSON object,
so a log aggregator can filter by `service`, `env`, `requestId` or `level` without
parsing prose.

### 1.1 Base fields on every line

| Field | Source | Example | Notes |
| --- | --- | --- | --- |
| `level` | Pino | `info` | Formatted to the label rather than the numeric level, so a log store does not need a mapping |
| `time` | `pino.stdTimeFunctions.isoTime` | `2026-12-13T09:24:13.482Z` | **ISO-8601, not epoch milliseconds.** ISO timestamps sort correctly in plain-text log stores and are unambiguous about the zone |
| `service` | `SERVICE_NAME` | `ams-api` | Distinguishes API from worker lines in a shared stream |
| `env` | `NODE_ENV` | `production` | |
| `instance` | `INSTANCE_ID`, else the pid | `api-7c9f4` | Identifies the replica, which is what makes a per-replica problem visible |
| `msg` | call site | `attendance roster submitted` | |

### 1.2 Request-scoped fields

| Field | Source | Notes |
| --- | --- | --- |
| `requestId` | `x-request-id`, else a UUID v4 | Honoured from the client when it matches `/^[A-Za-z0-9._~-]{8,128}$/`. It is attacker-controlled input that ends up in logs, so it is pattern-checked and length-bounded before use. |
| `method` | Express | Present on error lines |
| `url` / `route` | Express | `route` prefers the **matched route pattern**, never the raw URL, because a raw URL creates one log stream per record id |
| `code`, `status` | `AppError` | Present on error lines |
| `err.type`, `err.message`, `err.stack`, `err.code` | `serialiseError` | The stack is logged server-side and is **never** returned to a client |

### 1.3 Levels and their meanings

| Level | Used for |
| --- | --- |
| `fatal` | The process cannot continue |
| `error` | An unexpected failure, or an expected failure with a 5xx status |
| `warn` | A degraded condition that did not fail the request: Redis unavailable, cache write failure, blocked cross-origin request, invalidation skipped, rate limiting degraded, reconnect attempts exhausted, a transaction-less write |
| `info` | Lifecycle events: connected, ready, listening, shutting down |
| `debug` | Normal request-path detail: an error with a 4xx status, a cache miss that failed revalidation, a degraded cache read. Default level is `info`, so these are not emitted in production |
| `trace` | Not used in normal operation |
| `silent` | Tests that do not assert on logs |

The error handler chooses the level from the status and the code rather than from the
call site:

| Condition | Level |
| --- | --- |
| status ≥ 500 | `error` |
| `RATE_LIMITED` or `INVALID_CREDENTIALS` | `warn` |
| any other expected failure | `debug` |

That means a failed sign-in is information (visible at `info` deployments only for the
first two categories) while a `DEPENDENCY_UNAVAILABLE` is a page. A 404 from a typo is
not noise in the error stream.

### 1.4 Redaction

Configured centrally, not trusted to call sites. See
[security-model.md](security-model.md) §5 for the full path list. In summary: request
headers (`cookie`, `authorization`, `x-csrf-token`, `idempotency-key`), response
`set-cookie`, credential fields (`password`, `currentPassword`, `newPassword`,
`temporaryPassword`, `passwordHash`), tokens (`*.token`, `*.csrfToken`, `*.sessionId`,
`*.secret`, `*.passwordResetToken`) and connection strings (`*.uri`,
`*.connectionString`, `*.MONGODB_URI`, `*.REDIS_URL`, `*.REDIS_PASSWORD`,
`*.SESSION_SECRET`). The censor is `[redacted]` and the key is retained, so a reader can
see that a value existed and was withheld.

### 1.5 Logging rules for new code

1. Log an **identifier**, not the record. `{ sessionId, offeringId }` is useful;
   `{ session }` writes the whole document, including whatever field is added later.
2. Never log a request body. Log the validated field names, or nothing.
3. Use `err` for the error object so the serialiser produces a usable shape and
   redaction applies.
4. Include `requestId` on anything an operator would need to correlate with a user's
   report. In request-scoped code this comes from the request context, not from a
   parameter.
5. Log at `warn` only for a condition an operator should look at. A warn that fires on
   every request is a debug line with a louder name.

## 2. Request correlation and timing

Verified in `apps/api/src/infra/http/request-context.ts`.

| Mechanism | Detail |
| --- | --- |
| Correlation id | A client `x-request-id` is honoured when it matches `/^[A-Za-z0-9._~-]{8,128}$/`, otherwise a UUID v4 is generated. It is set on the response header and attached to the request for every log line, every error body and every audit entry. |
| `Server-Timing` | `total;dur=<ms>` is written by wrapping `res.writeHead`, so the client and the proxy can see total duration without shipping distributed traces. Durations are milliseconds to one decimal. |
| Request timeout | `REQUEST_TIMEOUT_MS` (default 30 000) starts a timer that, if the response has not been sent, calls the timeout handler and returns **503 `SERVICE_DEGRADED`** with the correlation id. The timer is cleared on `finish` and `close` and is `unref`'d so it never holds the event loop open. The handler is not force-cancelled; the slow operation is logged so it can be investigated. |

The single thread from a user's on-screen reference, through the response header, the
error body, the log lines, the cache decisions and the audit entry is the property that
makes an incident debuggable without a debugger.

## 3. Metric catalogue

Verified in `apps/api/src/infra/metrics.ts`. Default Node metrics are also collected with
the `ams_` prefix (`collectDefaultMetrics({ prefix: "ams_" })`), so event-loop lag,
process CPU, memory and GC are available without custom instrumentation.

| Metric | Type | Labels | Meaning |
| --- | --- | --- | --- |
| `ams_http_requests_total` | Counter | `method`, `route`, `status` | Requests handled. `route` is the **matched pattern** (`/api/v1/attendance/sessions/:id`), never the raw URL — labelling by raw URL would create one time series per record id and eventually take down the monitoring system. |
| `ams_http_request_duration_seconds` | Histogram | `method`, `route`, `status` | Latency in seconds. Buckets `0.01, 0.025, 0.05, 0.08, 0.15, 0.3, 0.5, 1, 2, 5`. The `_bucket` series are derived. |
| `ams_cache_hits_total` | Gauge | — | Cumulative cache hits since process start |
| `ams_cache_misses_total` | Gauge | — | Cumulative cache misses |
| `ams_cache_errors_total` | Gauge | — | Cumulative cache operation failures |
| `ams_cache_degraded_reads_total` | Gauge | — | Reads served directly from MongoDB because Redis was unavailable |
| `ams_mongo_up` | Gauge | — | 1 when the MongoDB ping succeeded during the last health probe |
| `ams_redis_up` | Gauge | — | 1 when the Redis ping succeeded during the last health probe |
| `ams_rate_limit_degraded_total` | Gauge | — | Requests limited per-instance because the distributed limiter was unavailable |
| `ams_jobs_processed_total` | Counter | `type`, `status` | Background jobs finished. `status` is `succeeded`, `failed` or `retried` |
| `ams_job_queue_depth` | Gauge | `state` (`queued`, `running`, `failed`) | Number of jobs by state |
| `ams_ready` | Gauge | — | 1 when every required dependency is reachable. **See the caveat below.** |

Every metric carries the default label `service` from `SERVICE_NAME`, so an API and a
worker instance can be distinguished in one registry.

### 3.1 Naming and semantics caveats

Two properties of the current implementation should be understood before writing an
alert or a dashboard against it:

1. **Four metrics named `*_total` are gauges, not counters.** `ams_cache_hits_total`,
   `ams_cache_misses_total`, `ams_cache_errors_total` and
   `ams_cache_degraded_reads_total` are declared as Prometheus `Gauge`s that are *set*
   from `CacheService.stats()` on each collection, not incremented. In Prometheus
   convention a `_total` suffix denotes a monotonically increasing counter, and
   `rate()` or `increase()` on a gauge produces nonsense. **Use these as absolute
   values, or convert them to counters.** `ams_http_requests_total` and
   `ams_jobs_processed_total` are genuine counters and are safe with `rate()`.
2. **`ams_cache_hits_total` etc. are cumulative since process start, not since scrape.**
   A process restart resets them to zero, which a counter-aware query handles and a
   naive "value dropped" alert does not.
3. **`ams_ready` currently tracks MongoDB only.** `setMongoUp` writes both
   `ams_mongo_up` and `ams_ready`; `setRedisUp` writes only `ams_redis_up`. Since
   production requires Redis (`REDIS_REQUIRED`), a readiness gate that ignores Redis
   would report ready while every authenticated route is failing closed with 503. The
   readiness *route* must therefore consider `ams_redis_up` as well; this is recorded in
   [KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).

## 4. Health and readiness semantics

**Design intent** — the routes below are specified, and the probes they would use are
verified; the routers themselves could not be found in the repository.

| Endpoint | Purpose | Checks | Response |
| --- | --- | --- | --- |
| `GET /health` | **Liveness.** Is the process alive and able to work? | Nothing external. Always 200 while the event loop is running. | `200 { status: "ok", service, instance, uptimeSeconds, version }` |
| `GET /health/ready` | **Readiness.** Should this instance receive traffic? | MongoDB ping; Redis ping when `REDIS_REQUIRED`; transaction support flag; job queue depth | `200 { status: "ready", checks: {...} }` or `503 { status: "not_ready", checks: {...} }` |
| `GET /metrics` | Prometheus exposition | — | `200` with `registry.contentType()` and `registry.metrics()`. Should be reachable only from the monitoring network in production. |
| `GET /api/v1/openapi.json` | The OpenAPI 3.1 document | — | Design intent; see [api/conventions.md](../api/conventions.md) |
| `GET /docs` | Browsable API reference | — | Design intent. The API's CSP (`default-src 'none'`) forbids loading anything, so this route must set its own headers explicitly. |

Semantics that matter, and why they are separate:

- **Liveness must not depend on a dependency.** If `/health` checked MongoDB, then a
  database blip would cause the orchestrator to restart every API replica — turning a
  recoverable dependency outage into a correlated restart storm. Liveness answers one
  question: is this process wedged?
- **Readiness must depend on the dependencies the request path needs.**
  `/health/ready` returning not-ready removes the replica from the load balancer while
  leaving it alive to recover. Because authentication fails closed, an instance with no
  Redis can serve almost nothing, so it should not receive traffic.
- **A degraded-but-serving instance is ready.** Cached reads fall back to MongoDB, so
  the API is still useful with Redis down for unauthenticated and read paths that do not
  need a session. Readiness therefore distinguishes "degraded" from "not ready"; the
  distinction is surfaced in the response body rather than by a 503.
- **Readiness responses must not leak connection strings.** `redactUri` and
  `redactRedisUrl` strip credentials before a URI appears in health output.
- **The worker has its own readiness.** The worker is not behind the load balancer; its
  readiness is the ability to claim a job, and its health is the `ams_job_queue_depth`
  and `ams_jobs_processed_total` metrics rather than an HTTP endpoint.

## 5. Alerting suggestions

Thresholds are starting points for an institution's own baseline, not tuned values.
`p95` refers to the quantile over a 5-minute window unless stated.

| Alert | Condition | Severity | Why it matters |
| --- | --- | --- | --- |
| API down | `up{job="ams-api"} == 0` for 2 min | Critical | No instance is serving |
| Readiness failing | `ams_ready == 0` for 2 min | Critical | Instances are alive but receiving no traffic, or are all excluded |
| MongoDB unreachable | `ams_mongo_up == 0` for 1 min | Critical | Nothing can be written; every mutation fails |
| Redis unreachable | `ams_redis_up == 0` for 1 min | Critical in production | Authenticated routes fail closed with 503; sessions cannot be created |
| Elevated 5xx | `sum(rate(ams_http_requests_total{status=~"5.."}[5m])) / sum(rate(ams_http_requests_total[5m])) > 0.02` for 5 min | Critical | A 2 % error rate is not noise on an academic system |
| Dependency failures | `rate(ams_http_requests_total{status="503"}[5m]) > 0` sustained 5 min | Critical | Distinguish from 5xx caused by bugs |
| Read latency budget | `histogram_quantile(0.95, sum(rate(ams_http_request_duration_seconds_bucket[5m])) by (le, route)) > 0.3` for 10 min on read routes | Warning | The documented read budget is p95 < 300 ms |
| Write latency budget | same with `> 0.5` on write routes | Warning | The documented write budget is p95 < 500 ms |
| Cached dashboard budget | same with `> 0.08` on dashboard routes | Warning | The documented cached-dashboard budget is p95 < 80 ms |
| Cache hit ratio collapsed | `ams_cache_hits_total / (ams_cache_hits_total + ams_cache_misses_total) < 0.5` over 10 min, with traffic above a floor | Warning | MongoDB load rises and latency follows; see the runbook |
| Cache degraded reads rising | `increase(ams_cache_degraded_reads_total[10m]) > 0` | Warning | Redis is unavailable or timing out; reads are bypassing the cache |
| Rate limiting degraded | `ams_rate_limit_degraded_total > 0` | Warning | An attacker can bypass a per-instance limit across replicas |
| Authentication failing | `rate(ams_http_requests_total{status="401"}[5m])` above a baseline | Warning | A burst may be a credential-stuffing attempt; see the runbook |
| Login attempts blocked | `rate(ams_http_requests_total{status="429",route=~".*auth.*"}[5m]) > 0` sustained | Warning | Either an attack or a misconfigured client retrying |
| Job failures | `increase(ams_jobs_processed_total{status="failed"}[15m]) > 3` | Warning | Imports, reports and notifications are not completing |
| Job queue depth growing | `ams_job_queue_depth{state="queued"}` increasing over 15 min | Warning | The worker is not keeping up, or is not running |
| No jobs processed | `rate(ams_jobs_processed_total[15m]) == 0` while `ams_job_queue_depth{state="queued"} > 0` | Critical | The worker is dead or cannot reach MongoDB |
| p99 latency | `histogram_quantile(0.99, ...) > 2` for 10 min | Warning | Long tails are usually one slow endpoint; use the `route` label to find it |
| Event loop blocked | `ams_nodejs_eventloop_lag_p99_seconds > 0.5` | Warning | Synchronous work is starving the request path — most often a large synchronous CSV parse |
| Memory pressure | `ams_process_resident_memory_bytes` approaching the container limit | Warning | The usual cause is an unbounded in-memory accumulation, not the cache, which is in Redis |

Route labels in the histogram make it possible to alert on a specific endpoint rather
than on the service as a whole, which is what turns a latency alert into an actionable
one.

## 6. Graceful shutdown

**Design intent** for the handlers; the configuration they depend on is verified.

On `SIGTERM` or `SIGINT`, both the API and the worker must:

```mermaid
sequenceDiagram
    autonumber
    participant O as Orchestrator / operator
    participant P as Process
    participant H as HTTP server
    participant J as Job processor
    participant M as MongoDB
    participant R as Redis

    O->>P: SIGTERM
    P->>P: mark shutting down (a second signal may force exit)
    P->>H: stop accepting new connections
    Note over H: In-flight requests are allowed to finish,<br/>bounded by REQUEST_TIMEOUT_MS
    P->>J: stop claiming new jobs
    Note over J: The lease on any running job is released or<br/>allowed to expire, so another worker can retry it.<br/>No job is abandoned in a half-applied state.
    H-->>P: all in-flight requests complete or time out
    P->>M: close the Mongoose connection
    P->>R: close the Redis client
    P->>P: exit 0
```

| Step | Requirement |
| --- | --- |
| 1 | A signal handler is registered for `SIGTERM` and `SIGINT`. The first signal begins a graceful drain; a second forces exit so a hung process is not unkillable. |
| 2 | The HTTP server stops accepting new connections. Readiness must already be reporting not-ready, so the load balancer has stopped routing to this instance. |
| 3 | In-flight requests are allowed to complete, bounded by `REQUEST_TIMEOUT_MS` (30 s default). This is why the request timeout exists: it puts a ceiling on how long a drain can take. |
| 4 | The worker stops claiming jobs. A job holding a lease is either finished or released; an abandoned lease expires after `JOBS_LEASE_MS` (300 s default) and the job becomes claimable again. **Job state is in MongoDB, so an abrupt termination loses at most the in-progress attempt, not the job.** |
| 5 | MongoDB is closed with `close(false)` — no forceful drop of in-flight operations. |
| 6 | Redis is closed with `quit()`, falling back to `destroy()` if the socket is already broken. |
| 7 | The process exits 0. |

Operational consequences:

- **Orchestrator grace periods must exceed the drain time.** If a container is killed
  30 s after `SIGTERM` while `REQUEST_TIMEOUT_MS` is also 30 s, some requests will be
  cut off. Set the grace period comfortably above the request timeout — 40–60 s for the
  default configuration.
- **`preStop` sleeping is not needed if step 2 works.** Removing the instance from the
  load balancer before the drain begins is the orchestrator's job via the readiness
  probe.
- **A rollout never flushes the cache.** Sessions survive a deploy because they are in
  Redis, so users are not signed out by a release. The exception is a change to
  `SESSION_SECRET`, which invalidates every session and every CSRF token.
- **`docker compose down` does not drain.** A compose `down` sends `SIGTERM` and then
  `SIGKILL` after a timeout; a `stop_grace_period` must be set for the same reason as an
  orchestrator grace period.

## 7. What is not observed

Stated explicitly so no one assumes otherwise:

| Not observed | Consequence |
| --- | --- |
| Distributed tracing | There is no span propagation. Correlation is by `x-request-id` and `Server-Timing`, which is enough to find the log lines but does not give a waterfall across services. The product is a single API plus a worker, so the value is limited. |
| Per-cache-key hit rates | Only aggregate hits, misses and degraded reads. A single pathological key is not visible without adding a label, which would explode cardinality. |
| Database-level metrics | `ams_mongo_up` is a ping, not a metric. Slow queries, index usage and replication lag are only available from MongoDB's own tooling. |
| Real user monitoring | No client-side performance telemetry. The performance budgets are measured server-side at best. |
| Business metrics | No counter for "assessments published" or "rosters submitted"; those are recoverable from the audit log, which is the right place for them. |
| Audit-log write failures | An audit write is part of the mutation's transaction where possible. A non-transactional audit append that fails must not silently succeed; it must be logged at error. This is an implementation requirement recorded in `KNOWN-LIMITATIONS.md` rather than a verified behaviour. |
