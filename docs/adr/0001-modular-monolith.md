# 0001 — Modular monolith rather than microservices

## Status

Accepted

## Date

2026-12-13

## Context

The product serves three portals — student, faculty and administrator — over one
academic domain: attendance and internal assessment. The team is small, the domain is a
single bounded problem, and the deployment target is modest: a Docker Compose stack with
one API, one worker, one web application, MongoDB and Redis.

Several properties of the problem push against service decomposition:

- **Write transactions cross concerns.** Enrolling a whole section into an offering,
  publishing an assessment with its results, and importing students all write to several
  collections and must be atomic. `connectMongo` detects replica-set support at boot
  specifically so that multi-document transactions work
  (`apps/api/src/infra/mongo.ts`, verified). A transaction cannot span two services
  without a saga and compensating actions.
- **The read patterns are joins.** The student dashboard needs attendance tallies,
  published results, announcements and an unread count in one authorised read
  (`packages/contracts/src/dashboard.ts`). The faculty dashboard needs every assignment
  enriched with pending-roster and draft-assessment counts. In a service split, each of
  these becomes a fan-out with its own failure modes and latency budget.
- **The hot path is small and shared.** The same domain functions
  (`packages/domain/src/attendance.ts`, `assessment.ts`) must produce identical numbers
  in the API, the worker and the client. A service boundary would make that a data
  contract problem rather than a shared library.
- **Operational surface is a real cost.** One image, one log stream, one metrics
  endpoint, one health check and one deployment process is a per-service cost that
  multiplies by the number of services. With a small team, the operational tax of
  microservices would be paid before any benefit accrued.
- **The domain is not yet stable.** Course definition versus offering, the publication
  workflow, the correction workflow and the permission model have all been designed
  during this work. A service boundary drawn now would freeze an interface that is still
  moving, and unpicking a bad boundary across a network is far more expensive than
  moving a module inside a process.

## Decision

Build a **modular monolith**: one deployable API process (`apps/api`) organised as
independently bounded domain modules (auth, users, academic structure, courses,
enrolments, attendance, assessments, corrections, communication, reports, imports, jobs,
audit). A separate worker process (`apps/worker`) runs background work but shares the
same domain packages and the same MongoDB database; it is a process split, not a service
split.

The boundary rules that make this a *modular* monolith rather than a tangle:

1. A module owns its collections, its service, its validators and its serialisers.
2. A module may call another module's **service**, never its model.
3. The permitted dependency direction is fixed: foundation → teaching → academic record
   → service, with `audit` as a sink.
4. A cycle in that graph is a design error, not an inconvenience to work around.
5. Shared academic rules live in `packages/domain` and are used by every caller rather
   than reimplemented.

## Consequences

### Positive

- **Correct transactions are the easy path.** Atomic multi-collection writes use a real
  MongoDB transaction, not a saga. There is no compensating-delete code to get wrong.
- **One deployment, one debug story.** A request's `requestId` appears in the API log,
  the audit entry and the error body, and there is no service boundary in between to
  break the thread.
- **The domain rules cannot diverge.** The API, the worker and the client import the same
  pure functions.
- **Refactoring across a boundary is a rename, not a migration.** During this work the
  course-definition/offering split, the cache key layout and the permission model all
  changed shape. Each change was a compile error, not a coordinated deploy.
- **Testing is straightforward.** An integration test drives the real HTTP surface
  against a transactional MongoDB and asserts on real collections.
- **Extraction remains possible.** Because the boundary is expressed as services with
  DTO contracts, a module can be lifted out later without redesigning its interface.

### Negative

- **A single deploy unit means a single blast radius.** A memory leak or an event-loop
  block in one module affects every request in that process. Mitigations: bounded page
  sizes, `sortBy` allow-lists, a hard request timeout, and the worker being a separate
  process so long-running jobs cannot starve request handling.
- **Scaling is coarse-grained.** Import-heavy traffic and read-heavy dashboard traffic
  cannot be scaled independently until a module is extracted. The worker process is the
  one existing concession: job processing scales separately from request handling.
- **Discipline is required, not enforced.** Nothing compiles a module out of another
  module's model. The boundaries hold because they are reviewed and because the
  dependency direction is documented. This is a real risk and the main thing that would
  justify revisiting the decision.
- **A shared database means a shared connection pool.** `MONGODB_MAX_POOL_SIZE` (default
  20) is per process, so API replicas and the worker compete for the same server-side
  connection limit.
- **One language, one runtime, one failure mode for everything.** There is no
  polyglot option, and no ability to give report generation a different memory profile
  without splitting it out.

## Alternatives considered and why rejected

### Microservices from the start

Rejected. The transaction boundaries are genuinely cross-cutting, so the first thing we
would have built is a saga framework for operations that are naturally atomic. The read
patterns are joins, so the second thing would have been a read model with an
eventual-consistency window — in a product where a student's attendance percentage and a
published mark must be *correct*, not eventually correct. The operational cost would be
paid immediately against an unsettled domain.

The concrete signal that would change this answer is listed in the decision record for
scaling: import and export work starving request handling, notification fan-out becoming
bursty and large, the audit log outgrowing the primary database, or a module needing a
different runtime. None of those is observable yet, so the decision is made on evidence
rather than aesthetics.

### A shared database with services as thin CRUD layers

Rejected. This is the worst of both worlds: the operational cost of services with none of
the isolation benefit, because the transaction still cannot span them and every service
is still coupled through shared tables and a shared schema. It also makes the domain
rules impossible to place — a rule that spans attendance and enrolments has no home.

### Three deployables under one HTTP edge

This is the current shape in part: the API and the worker are separate processes.
Extending it to *three* service images (a separate attendance service and a separate
assessment service) was rejected because attendance and assessment share the same
authorisation model, the same enrolment data and the same dashboard assembly, so the
split would create more calls than boundaries.

### A single process with no internal module boundaries

Rejected explicitly, because this is what the monolith would decay into without the
rules. The value of the decision is not "one process"; it is "one process with boundaries
that are drawn as if they were services", so that extraction is a deployment change
rather than a rewrite.

### A serverless function per endpoint

Rejected. Attendance submission and marks entry are synchronous by requirement — the API
must confirm persistence before responding — and a function-per-endpoint model multiplies
cold starts on a product whose busiest moments are a class ending (hundreds of faculty
submitting registers) and results being published (every student loading a dashboard at
once). Connection pooling to MongoDB from a burst of functions is also a known failure
mode, and the deployment target is a Compose stack rather than a function platform.
