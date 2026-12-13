# System Architecture

**Status:** mixed. The container topology, cache mechanism, session mechanism and
configuration are **verified** against `apps/api/src` and
`apps/api/src/config/env.ts`. Route registration, the web application and the
worker implementation are **design intent** — see
[KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).

## 1. What the system is

The AMS is a **modular monolith**: one deployable API process, internally divided
into domain modules that do not reach into each other's persistence. It serves
three portals — student, faculty and administrator — from one HTTP API and one
MongoDB database.

Three properties drive every other decision:

1. **MongoDB is the authoritative store.** Redis never holds attendance records or
   marks exclusively. Every derived value can be recomputed from MongoDB.
2. **The API is stateless.** Session state lives in Redis, addressed by a cookie;
   any replica can serve any request. See
   [authentication.md](authentication.md).
3. **Academic records are archived, never deleted.** See
   [adr/0010-archive-not-delete.md](../adr/0010-archive-not-delete.md).

## 2. Container view

```mermaid
flowchart TB
    subgraph client["Client tier"]
        Browser["Browser<br/>(student, faculty, administrator)"]
    end

    subgraph edge["Edge tier"]
        Proxy["nginx reverse proxy<br/>same-origin, TLS termination<br/><i>design intent</i>"]
    end

    subgraph app["Application tier"]
        Web["apps/web<br/>Next.js 16 App Router<br/><i>design intent</i>"]
        Api["apps/api<br/>Express 5 modular monolith<br/>stateless, N replicas<br/>/api/v1"]
        Worker["apps/worker<br/>background processor<br/><i>design intent</i>"]
    end

    subgraph data["Data tier"]
        Mongo[("MongoDB 8 replica set rs0<br/><b>system of record</b><br/>22+ collections")]
        Redis[("Redis<br/>sessions, rate limits,<br/>versioned cache,<br/>idempotency keys")]
    end

    Browser -->|"HTTPS"| Proxy
    Proxy -->|"/"| Web
    Proxy -->|"/api/*"| Api
    Web -->|"server-side fetch,<br/>same origin"| Proxy
    Api -->|"Mongoose, primary reads,<br/>majority writes"| Mongo
    Api -->|"one round trip per<br/>authenticated request"| Redis
    Worker -->|"claims leased jobs"| Mongo
    Worker -->|"wake-up signal only"| Redis

    Browser -.->|"polls unread count on<br/>navigation, no WebSocket"| Api
```

Notes on the container view:

- **Redis never holds academic records.** It holds the session record, rate-limit
  counters, cache values, version counters and idempotency records — all of which
  are either reconstructible or safe to lose. See
  [caching-strategy.md](caching-strategy.md) and
  [adr/0006-redis-responsibilities.md](../adr/0006-redis-responsibilities.md).
- **The worker is a separate process, not a separate service.** It runs the same
  domain code as the API and shares the Mongo connection settings
  (`apps/worker/package.json` depends on `@ams/api`, `@ams/contracts`,
  `@ams/domain`). Job state lives in MongoDB, so the transport carries no
  authority; see [adr/0007-background-job-execution.md](../adr/0007-background-job-execution.md).
- **No WebSocket or SSE channel exists, by decision.** Notifications are durable
  Mongo documents polled on navigation
  (`packages/contracts/src/notifications.ts`). This keeps the deployment a plain
  stateless API.

## 3. Component view — inside `apps/api`

```mermaid
flowchart TB
    subgraph transport["Transport layer — apps/api/src/infra/http"]
        Sec["security.ts<br/>Helmet, CSP, CORS, body limit, cookie parser"]
        ReqCtx["request-context.ts<br/>x-request-id, Server-Timing, request timeout"]
        Valid["validate.ts<br/>Zod parsing into req.validated"]
        Rate["rate-limit.ts<br/>fixed window, distributed with<br/>per-instance fallback"]
        Idem["idempotency.ts<br/>SET NX claim + response replay"]
        ErrH["error-handler.ts<br/>single error path"]
        Resp["respond.ts<br/>success and pagination envelopes"]
    end

    subgraph authz["Authorisation layer"]
        Session["session/session-store.ts<br/>Redis session records"]
        PermGuard["permission checks<br/>resource:action"]
        ScopeGuard["resource-scope checks<br/>own offering / section / student"]
    end

    subgraph modules["Domain modules (modular monolith)"]
        MAuth["auth"]
        MUsers["users"]
        MStructure["academic structure"]
        MCourses["courses and offerings"]
        MEnrol["enrolments"]
        MAtt["attendance"]
        MAssess["assessments"]
        MCorr["corrections"]
        MComm["announcements, notifications"]
        MReports["reports and exports"]
        MImports["imports"]
        MJobs["jobs"]
        MAudit["audit"]
    end

    subgraph domainpkg["packages/domain — pure rules, no I/O"]
        DAtt["attendance.ts"]
        DAssess["assessment.ts"]
    end

    subgraph infra["Infrastructure"]
        Cache["cache/cache.ts<br/>versioned keys, single-flight"]
        Store["cache/store.ts<br/>KeyValueStore"]
        RStore["cache/redis-store.ts"]
        MStore["cache/memory-store.ts"]
        MongoConn["mongo.ts"]
        Crypto["crypto/password.ts, crypto/tokens.ts"]
        Log["logger.ts"]
        Metrics["metrics.ts"]
    end

    Sec --> ReqCtx --> Rate --> Idem --> Valid
    Valid --> Session --> PermGuard --> ScopeGuard
    ScopeGuard --> modules
    modules --> domainpkg
    modules --> MongoConn
    modules --> Cache
    Infrastructure_note[" "]:::hidden
    Cache --> Store
    Store --> RStore
    Store --> MStore
    Rate --> Store
    Idem --> Store
    modules --> MAudit
    ErrH -.->|"catches every layer"| modules
    Log -.-> modules
    Metrics -.-> modules

    classDef hidden display:none
    class Infrastructure_note hidden
```

The ordering of the transport chain is part of the security model, not a style
choice: a hostile or oversized payload is rejected before any handler, validator or
database call sees it (`apps/api/src/infra/http/security.ts`).

## 4. Request lifecycle

### 4.1 Attendance submission (synchronous write)

Attendance submission is **synchronous by decision**. The API must confirm
persistence before it responds, because a faculty member standing in a classroom
needs to know the register is stored
(`packages/contracts/src/jobs.ts`).

```mermaid
sequenceDiagram
    autonumber
    participant C as Browser (faculty)
    participant P as Reverse proxy
    participant T as Transport chain
    participant S as Session store (Redis)
    participant G as Permission + scope guards
    participant A as Attendance service
    participant D as packages/domain
    participant M as MongoDB
    participant X as CacheService
    participant L as Audit log

    C->>P: POST /api/v1/attendance/sessions/:id/records<br/>cookie ams_sid, x-csrf-token, idempotency-key
    P->>T: forward, same origin
    T->>T: assign/propagate x-request-id
    T->>T: Helmet, CSP, CORS, body size limit (1 MB default)
    T->>T: rate limit (Redis INCR, per-instance fallback)
    T->>T: idempotency claim via SET NX
    T->>T: Zod validate body, query and params into req.validated

    T->>S: GET session record
    alt Redis unavailable
        S-->>T: unavailable
        T-->>C: 503 DEPENDENCY_UNAVAILABLE (fail closed)
    else session found
        S-->>T: session record
        T->>T: compare tokenVersion, derive and compare CSRF token (constant time)
        T->>G: hasPermission(attendance:record:write)?
        G->>G: is the caller assigned to this offering?
        alt scope check fails
            G-->>C: 403 SCOPE_DENIED
        end
    end

    A->>M: load session and current record versions
    A->>A: compare expectedVersion (optimistic concurrency)
    alt version mismatch
        A-->>C: 409 CONFLICT
    end
    A->>D: applyPolicy / summariseAttendance for derived values
    D-->>A: conducted, attended, percentage, standing, recovery
    A->>M: withTransaction: write records, bump session version
    M-->>A: committed (w: majority)
    A->>X: invalidate(plan)<br/>domain summary:student:<id>, domain sessions:offering:<id>
    X->>X: INCR version counters
    A->>L: append audit entry (actor, action, field diff, requestId)
    A-->>T: updated session + counts
    T->>T: cache the response body against the idempotency key
    T-->>C: 200 { data, meta }
```

Key points, all verified against code:

- **Fail-closed authentication.** `RedisSessionStore.assertAvailable()` throws
  `dependencyUnavailable("session")` (503) when Redis is unreachable
  (`apps/api/src/infra/session/session-store.ts`).
- **Optimistic concurrency.** `expectedVersion` is part of the save contract;
  a mismatch returns `CONFLICT` (`packages/contracts/src/attendance.ts`).
- **Cache invalidation is a version bump, never a wildcard delete.** An `INCR` is
  atomic and cannot block Redis (`apps/api/src/infra/cache/cache.ts`).
- **Ordering: commit first, then invalidate.** A failed bump is logged and counted,
  never propagated — the academic write has already committed, and refusing to
  return success because a cache bump failed would be worse than one stale
  dashboard.

### 4.2 Student dashboard read (cache path)

The student dashboard is one of the two most frequently loaded screens. It is a
single assembled response with a short TTL rather than six or eight REST calls
(`packages/contracts/src/dashboard.ts`).

```mermaid
sequenceDiagram
    autonumber
    participant C as Browser (student)
    participant T as Transport chain
    participant S as Session store (Redis)
    participant G as Permission guard
    participant X as CacheService
    participant K as KeyValueStore (Redis)
    participant A as Dashboard service
    participant M as MongoDB

    C->>T: GET /api/v1/dashboard/student<br/>cookie ams_sid
    T->>T: x-request-id, Helmet, CORS, rate limit
    T->>S: GET session
    alt Redis unavailable
        S-->>T: unavailable
        T-->>C: authenticated routes fail closed (503)
    else session found
        S-->>T: session record
        T->>G: hasPermission(attendance:read:self)
    end

    X->>K: MGET {ams:c:dashboards}:gen<br/>{ams:c:dashboards}:dv:student:<id>
    alt Redis reachable
        K-->>X: groupVersion, domainVersion
        X->>K: GET {ams:c:dashboards}:g<gv>:dstudent:<id>:v<dv>
        alt value present
            K-->>X: cached JSON
            X->>X: revalidate(cached)?<br/>re-check publication of any marks
            X-->>A: value, source = cache
        else value absent or revalidation failed
            K-->>X: nil
            X->>X: register single-flight for this logical key
            X->>A: load() — the only call that reaches MongoDB
            A->>M: attendance tallies, published results,<br/>announcements, unread count
            M-->>A: documents
            A->>A: summariseAttendance per subject,<br/>aggregateInternalTotal for published marks
            A-->>X: assembled dashboard
            X->>X: ttlWithJitter(180 s) with ±10 %
            X->>K: SET value EX <jittered ttl>
        end
    else Redis unavailable or read error
        X->>X: degradedReads += 1, log at debug
        X->>A: load() directly
        A->>M: read origin
        M-->>A: documents
        X-->>A: value, source = origin, degraded = true
    end

    A-->>T: dashboard + cached flag + degraded flag
    T-->>C: 200 { data, meta: { cached, degraded } }
```

Key points, all verified against code:

- **The cache is consulted only after authorisation.** Permission and scope checks
  run before any cached value can be returned; the cache is never an
  authorisation bypass.
- **`revalidate` closes the invalidation race.** Between reading the version and
  reading the value, a writer may have committed and bumped the version. For
  derived dashboards that is harmless. For anything whose visibility depends on a
  separate record — above all published assessment results — the read supplies a
  `revalidate` callback that re-checks the underlying publication state and forces
  a reload when it no longer holds. This is why an unpublished mark cannot leak
  from a warm cache.
- **Single-flight, not a distributed lock.** Concurrent misses for the same logical
  key share one loader invocation from an in-process `Map`. Worst case across N
  replicas is N redundant loads, which is deliberately preferred over the
  operational complexity of a Redis lock.
- **Degraded is explicit.** When Redis is unavailable, `getOrLoad` calls the loader
  directly and marks the result `degraded`, which the API echoes in `meta`.
  Nothing pretends the cache worked, and no read path fails because of Redis.

## 5. Layering rules

The API is layered. Each layer may call only the layer directly beneath it.

```mermaid
flowchart TD
    P["<b>Presentation</b><br/>apps/web — Next.js App Router<br/>renders, never authorises"]
    A["<b>API / transport</b><br/>routers, middleware, request validation,<br/>response envelope, error translation"]
    S["<b>Application service</b><br/>orchestration, transactions,<br/>resource-scope enforcement,<br/>cache invalidation plans"]
    D["<b>Domain</b><br/>packages/domain — pure rules,<br/>no I/O, no clock, no database"]
    R["<b>Data access</b><br/>Mongoose models, query builders,<br/>serialisers to DTOs"]
    I["<b>Infrastructure</b><br/>Mongo, Redis, Pino, Prometheus,<br/>Argon2, crypto, cache service"]

    P --> A --> S --> D
    S --> R --> I
    S --> I
    R --> I
```

Rules that are enforced by convention and review, and where possible by types:

| Rule | Why |
| --- | --- |
| The presentation layer never decides authorisation. It uses resolved permissions to choose what to *render*. | A client-side check is not a security boundary. `hasPermission` in `packages/contracts` documents this explicitly. |
| The transport layer never touches a Mongoose model directly. | Handlers read `req.validated`; only services query. |
| Domain code performs no I/O and reads no clock. | `packages/domain` is deterministic by construction, so the same rules can back the API, the worker and optimistic UI previews without disagreeing. |
| Resource-scope checks live in services, never in route guards. | A route guard knows the path, not the record. `packages/contracts/src/common/permissions.ts` states that scope enforcement is the second layer and is required. |
| Services return DTOs, never documents. | Prevents leaking internal field names, Mongoose internals and future internal fields (`apps/api/src/infra/serialisation.ts`, `apps/api/src/infra/http/respond.ts`). |
| Cache invalidation is declared by the mutation that causes it. | The blast radius lives next to the write, so a new writer cannot silently omit it (`apps/api/src/infra/cache/domains.ts`). |

## 6. Module boundaries

Modules are organised by academic capability, not by technical layer. A module owns
its collections, its service, its validators and its serialisers.

```mermaid
flowchart LR
    subgraph foundation["Foundation"]
        Users
        Auth
        Structure["Academic structure"]
    end
    subgraph teaching["Teaching"]
        Courses["Courses and offerings"]
        Assign["Faculty assignments"]
        Enrol["Enrolments"]
    end
    subgraph academic["Academic record"]
        Att["Attendance"]
        Assess["Assessments"]
        Corr["Corrections"]
    end
    subgraph service["Service"]
        Comm["Announcements, notifications"]
        Rep["Reports and exports"]
        Imp["Imports"]
        Jobs["Jobs"]
        Audit["Audit"]
    end

    Structure --> Courses --> Assign
    Courses --> Enrol
    Courses --> Att
    Courses --> Assess
    Enrol --> Att
    Enrol --> Assess
    Assign --> Att
    Assign --> Assess
    Att --> Corr
    Assess --> Corr
    Att --> Rep
    Assess --> Rep
    Att --> Comm
    Assess --> Comm
    Auth --> Audit
    Corr --> Audit
    Imp --> Jobs
    Rep --> Jobs
```

Boundary rules:

- **A module may call another module's service, never its model.** The dependency
  graph above is the permitted direction; a cycle is a design error.
- **`audit` is a sink.** Every mutating module writes to it; it depends on nothing
  except `users` for actor resolution.
- **`jobs` is a sink with one edge back out:** the worker dispatches into a job
  registry whose handlers call the owning module's service, so the job type
  catalogue stays aligned with the modules (`jobs.ts` `JOB_TYPES`).
- **Shared academic rules live in `packages/domain`, not in a module.** Attendance
  arithmetic and internal-total aggregation are used by at least three callers, so
  duplicating them would guarantee divergence.

## 7. Why a modular monolith

**Decision.** One deployable API process with independently organised domain
modules. See [adr/0001-modular-monolith.md](../adr/0001-modular-monolith.md) for
the full record.

Reasons that apply concretely here:

1. **The transaction boundaries are real and cross-cutting.** Enrolling a whole
   section into an offering, publishing an assessment and importing students are
   multi-collection writes that must be atomic. MongoDB multi-document transactions
   are available (the deployment runs a single-node replica set, and
   `connectMongo` detects transaction support at boot), but a transaction cannot
   span two services without a saga. A monolith makes the correct thing the easy
   thing.
2. **The read patterns are joins.** A dashboard needs tallies, published results,
   announcements and an unread count. A service boundary would turn one indexed
   query batch into a fan-out of network calls, or force a read model that has to be
   kept consistent.
3. **The team is small.** Operational surface — one image, one log stream, one
   metrics endpoint, one health check — is a real cost that microservices multiply
   by the number of services.
4. **The domain is not yet stable.** Extracting a service is cheap once a module's
   boundary has stopped moving; doing it early freezes the wrong interface.

### Signals that would justify extracting a service

Extraction should be driven by evidence, not aesthetic preference. The concrete
triggers, in rough order of when they would appear:

| Signal | Observable form | Candidate extraction |
| --- | --- | --- |
| Import and export work starves request handling | Job queue depth grows while `ams_http_request_duration_seconds` p95 also grows; CPU on API replicas is dominated by CSV parsing | `imports` and `reports` into a dedicated worker service |
| Notification fan-out becomes bursty and large | Bulk notification jobs must write hundreds of thousands of documents and are rate-limited by the notification provider | `notifications` |
| The audit log outgrows the primary database | `audit_logs` is the largest collection by volume; audit writes compete with academic reads for the same IOPS | `audit` moved to an append-only store or a separate cluster |
| Read traffic dwarfs write traffic | Dashboard reads outnumber writes by orders of magnitude and replicas cannot be scaled by adding API pods because Mongo is the bottleneck | A read model or analytics service fed by change streams |
| A module needs a different runtime or scaling profile | Report generation needs more memory or a different concurrency model than the request path | `reports` |
| A compliance boundary appears | An institution requires assessment data to be physically separated, or an external registrar system must be integrated | `assessments` |

Each of these is measurable from the existing metrics (`ams_http_request_duration_seconds`,
`ams_job_queue_depth`, `ams_jobs_processed_total`) plus collection statistics, so the
decision can be made from data rather than argument. The prerequisite for any
extraction is that the module's service interface is already the only way in, which
the boundary rules above are designed to guarantee.

## 8. Statelessness and horizontal scaling

**The API holds no request-affine state.** Everything a request needs is either in
the cookie, in Redis, or in MongoDB:

| State | Where it lives | Consequence for scaling |
| --- | --- | --- |
| Identity and permissions | Redis session record, keyed by `ams_sid` | Any replica can serve any request |
| Rate-limit counters | Redis, with a per-instance in-memory fallback | Distributed limit is correct across replicas; see the caveat below |
| Cache | Redis, keyed with version counters | Replicas share a warm cache; a version bump invalidates for all of them |
| Idempotency records | Redis | A retry may land on a different replica and still be replayed |
| Academic data | MongoDB | Shared; reads use `readPreference: primary` |
| Uploaded file staging | MongoDB (`import_batches`) | No local disk dependency; see [database-schema.md](database-schema.md) |

Consequences and caveats:

- **Add replicas freely behind the proxy.** No sticky sessions are required,
  because there is no in-process session store in production. `MemorySessionStore`
  exists for tests only and the application is documented as refusing to select it
  outside `NODE_ENV=test` (`apps/api/src/infra/session/session-store.ts`).
- **MongoDB is the first bottleneck, not the API.** `MONGODB_MAX_POOL_SIZE`
  defaults to 20 connections per process; N replicas multiply that. Size the pool
  against the deployment's connection limit, and prefer vertical scaling of MongoDB
  before adding API replicas past the point where the database saturates.
- **Degraded rate limiting is weaker by a factor of N.** When Redis is unavailable,
  limits are enforced per instance, so N replicas admit up to N times the intended
  traffic. This is deliberately fail-restrictive rather than fail-open — an attacker
  cannot bypass throttling by knocking over Redis — but it is a real weakening and
  it is logged at warn and counted in `ams_rate_limit_degraded_total`
  (`apps/api/src/infra/http/rate-limit.ts`).
- **Sign-in is stricter than the rest.** Sign-in additionally requires a working
  session store, so when Redis is down the request fails with 503 before any
  password is verified. A per-instance login throttle would be trivially bypassed
  by round-robin.
- **Long requests are bounded.** `REQUEST_TIMEOUT_MS` defaults to 30 s; the
  middleware clears its timer on `finish` and `close` and returns a definitive
  `SERVICE_DEGRADED` rather than holding the socket
  (`apps/api/src/infra/http/request-context.ts`).
- **Graceful shutdown.** Replicas must drain on `SIGTERM`/`SIGINT` — stop accepting
  new connections, finish in-flight requests, close Mongo and Redis. See
  [observability.md](observability.md).

## 9. Deployment topology

Verified from `apps/api/src/infra/http/security.ts` and `env.ts`; the Compose files
themselves are design intent (see
[operations/deployment.md](../operations/deployment.md)).

- The browser talks to **one origin**. In production, nginx serves the Next.js
  application at `/` and proxies `/api/*` to the API. This removes cross-origin
  complications entirely and is why CORS is a closed allow-list used only for
  exceptional direct access.
- **`TRUST_PROXY` must match the actual proxy hop count.** It decides whether
  `req.ip` honours `X-Forwarded-For`, and therefore whether rate limits can be
  spoofed. The default is `loopback`, which is correct for the documented
  same-host proxy layout and wrong for a load balancer chain.
- **Cookies are `SameSite=Lax`, `HttpOnly`, and `Secure` in production.** The CSRF
  cookie is the one exception to `HttpOnly`, because the client must read it to echo
  it in a header — that is the whole point of double-submit.
- **MongoDB runs as a single-node replica set (`rs0`)** so multi-document
  transactions work locally. This is an availability caveat, documented honestly in
  [backup-recovery.md](../operations/backup-recovery.md).
