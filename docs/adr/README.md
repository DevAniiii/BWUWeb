# Architecture Decision Records

An ADR records a decision that was made, the context it was made in, and what it costs.
It is not a design document: the *what* lives in [../architecture/](../architecture/).
The *why* lives here, and the most valuable part of each record is the alternatives that
were rejected and the reason they were rejected. A future maintainer who wants to
overturn a decision needs to know whether the reason still holds.

## Format

Every record uses the same headings: **Title**, **Status**, **Date**, **Context**,
**Decision**, **Consequences** (positive and negative), and **Alternatives considered and
why rejected**. Consequences are stated as costs as well as benefits; a record with no
negative consequences has not been written honestly.

## Status values

| Status | Meaning |
| --- | --- |
| Accepted | The decision is in force |
| Superseded by NNNN | A later record replaced it; the earlier record is kept for history |
| Deprecated | Still in force but should not be followed for new work |
| Proposed | Not yet in force |

## Index

| # | Title | Status | Date | Decision |
| --- | --- | --- | --- | --- |
| [0001](0001-modular-monolith.md) | Modular monolith rather than microservices | Accepted | 2026-12-13 | One deployable API organised as independently bounded domain modules; extract a service only when a measurable signal demands it |
| [0002](0002-mongodb-as-system-of-record.md) | MongoDB as the system of record | Accepted | 2026-12-13 | MongoDB holds every academic fact; Redis holds only derived, reconstructible or short-lived state |
| [0003](0003-server-side-sessions-over-jwt.md) | Server-side sessions over stateless JWT | Accepted | 2026-12-13 | Sessions live in Redis and are addressed by an `HttpOnly` cookie, accepting one round trip per request in exchange for instant revocation |
| [0004](0004-course-definition-vs-offering.md) | Course definition and course offering are separate entities | Accepted | 2026-12-13 | A reusable subject is a `course`; the same subject taught to one section in one term is a `course_offering`, and all records reference the offering |
| [0005](0005-versioned-cache-invalidation.md) | Versioned cache keys rather than wildcard invalidation | Accepted | 2026-12-13 | Invalidate by incrementing a version counter, so old keys become unreachable and expire by TTL |
| [0006](0006-redis-responsibilities.md) | Redis is used selectively, for named workloads only | Accepted | 2026-12-13 | Sessions, short-lived codes, rate limits, derived caches, idempotency keys and version counters; never a mirror of a MongoDB collection |
| [0007](0007-background-job-execution.md) | Background job state lives in MongoDB, not the queue transport | Accepted | 2026-12-13 | The authoritative job record is a leased MongoDB document, because the available Redis eviction policy can silently discard queued jobs |
| [0008](0008-absence-is-not-zero.md) | Absence is not zero | Accepted | 2026-12-13 | `not_graded` is excluded from the denominator and marks the component incomplete; `absent` and `not_submitted` are decided outcomes |
| [0009](0009-configurable-assessment-schemes.md) | Internal-assessment arithmetic is driven by a configurable scheme | Accepted | 2026-12-13 | Weightages, required counts, best-of rules, missing-mark treatment and rounding are data with an explicit scope |
| [0010](0010-archive-not-delete.md) | Academic records are archived, never deleted | Accepted | 2026-12-13 | Every academic record carries an archive lifecycle and no delete path is exposed |
| [0011](0011-permission-strings-over-role-checks.md) | Permission strings rather than role checks | Accepted | 2026-12-13 | Authorise against `resource:action` with role as a default bundle, plus a separate resource-scope layer |
| [0012](0012-tanstack-table-over-hand-rolled-grids.md) | TanStack Table rather than hand-rolled grids | Accepted | 2026-12-13 | Use TanStack Table v9 for the product's many dense, server-paginated tables |
