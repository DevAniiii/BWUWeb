# University Academic Management System — Engineering Documentation

This directory is the authoritative engineering documentation for the University
Academic Management System (AMS): a three-portal academic management product that
records **attendance** and **internal assessment** (CT-1, CT-2 and assignments).

It is written for the next maintainer. It documents what the system is, why it was
built the way it was, and — just as importantly — which parts are implemented and
which are still intent. Where a statement can be checked against source code, the
file it was checked against is named.

## How to read this documentation

Read in this order:

1. [product/scope.md](product/scope.md) — what the product does, and what it
   deliberately does not do.
2. [architecture/system-architecture.md](architecture/system-architecture.md) — the
   shape of the system and how a request flows through it.
3. [architecture/domain-model.md](architecture/domain-model.md) — the academic data
   model, including the course-definition/course-offering split that everything else
   depends on.
4. The remaining architecture documents for the rule sets and mechanisms.
5. [adr/README.md](adr/README.md) — the decision record, which explains *why* rather
   than *what*.
6. [operations/](operations/) before deploying anything.
7. [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md) before trusting anything.

Cross-references are deliberate: content lives in one file and is linked from
others rather than duplicated, so a correction cannot leave two files disagreeing.

## Documentation status

The repository was assembled in parallel by several engineers. The documentation
distinguishes three levels of confidence, and every file states which applies at
the top.

| Status | Meaning |
| --- | --- |
| **Verified** | The statement was read directly from source code in this repository at the time of writing. |
| **Verified (tests)** | The statement is backed by an existing automated test that exercises it. |
| **Design intent** | The statement describes the agreed design. The implementing code could not be found in the repository at the time of writing. It is not a claim that the behaviour exists. |

### Verified against code

| Area | Source |
| --- | --- |
| Attendance arithmetic, recovery formulae, standing | `packages/domain/src/attendance.ts`, `attendance.test.ts` |
| Internal-assessment aggregation, missing-mark rules | `packages/domain/src/assessment.ts`, `assessment.test.ts` |
| Permission catalogue, role defaults, resolution precedence | `packages/contracts/src/common/permissions.ts`, `permissions.test.ts` |
| API error catalogue and HTTP statuses | `packages/contracts/src/common/api.ts` |
| Domain enumerations (roles, statuses, job types, policy scopes) | `packages/contracts/src/common/enums.ts` |
| Request/response DTOs for every module | `packages/contracts/src/*.ts` |
| Cache groups, cache domains, invalidation plans | `apps/api/src/infra/cache/domains.ts` |
| Versioned cache key layout, jitter, single-flight, degraded reads | `apps/api/src/infra/cache/cache.ts` |
| Session record shape and Redis storage | `apps/api/src/infra/session/session-store.ts` |
| CSRF derivation, token primitives, constant-time comparison | `apps/api/src/infra/crypto/tokens.ts` |
| Argon2id parameters and PHC-based rehash detection | `apps/api/src/infra/crypto/password.ts` |
| Environment schema, defaults and production refinements | `apps/api/src/config/env.ts` |
| Metrics catalogue and labels | `apps/api/src/infra/metrics.ts` |
| Log redaction paths | `apps/api/src/infra/logger.ts` |
| MongoDB connection hardening, transaction detection | `apps/api/src/infra/mongo.ts` |
| Rate-limiting algorithm and degraded behaviour | `apps/api/src/infra/http/rate-limit.ts` |
| Idempotency semantics | `apps/api/src/infra/http/idempotency.ts` |
| Transport security: Helmet, CSP, CORS, body limits, cookies | `apps/api/src/infra/http/security.ts` |
| Error translation and the single error path | `apps/api/src/infra/http/error-handler.ts` |
| Request correlation and timeouts | `apps/api/src/infra/http/request-context.ts` |
| Request validation and mass-assignment containment | `apps/api/src/infra/http/validate.ts` |
| Collection name registry, schema conventions | `apps/api/src/infra/db/schema-conventions.ts` |
| `users` and settings/policy collection schemas and indexes | `apps/api/src/modules/users/user.model.ts`, `apps/api/src/modules/settings/settings.model.ts` |
| Audit action catalogue | `packages/contracts/src/audit.ts` |
| Legacy portal behaviour and scope | `legacy/bwuweb-portal/` |

### Design intent, not yet verifiable in code

| Area | Documentation |
| --- | --- |
| Collection schemas for everything except `users`, `institutional_settings`, `attendance_policies` and `assessment_schemes` | [architecture/database-schema.md](architecture/database-schema.md) |
| HTTP routes, handlers and the OpenAPI document | [api/endpoints.md](api/endpoints.md) |
| Background job claiming, leases and the worker process | [adr/0007-background-job-execution.md](adr/0007-background-job-execution.md) |
| Audit-log writer | [architecture/security-model.md](architecture/security-model.md) |
| CSV import pipeline | [product/user-journeys.md](product/user-journeys.md) |
| Docker Compose, reverse proxy, backups, CI | [operations/deployment.md](operations/deployment.md) |
| The web application, its navigation tree and design tokens | [product/information-architecture.md](product/information-architecture.md) |
| Performance budgets | [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md) — these are targets, not measurements |

`docs/KNOWN-LIMITATIONS.md` is the single place where the gaps are enumerated. If a
document in this directory and that file appear to disagree about whether something
exists, `KNOWN-LIMITATIONS.md` is correct.

## Index

### Product

| Document | Covers |
| --- | --- |
| [product/scope.md](product/scope.md) | In scope, out of scope and why; boundary cases |
| [product/user-journeys.md](product/user-journeys.md) | Ten end-to-end journeys for students, faculty and administrators |
| [product/information-architecture.md](product/information-architecture.md) | Portal navigation, page ownership, design tokens, responsiveness, accessibility |

### Architecture

| Document | Covers |
| --- | --- |
| [architecture/system-architecture.md](architecture/system-architecture.md) | Container and component views, request lifecycles, layering, module boundaries, modular-monolith rationale, horizontal scaling |
| [architecture/domain-model.md](architecture/domain-model.md) | Entity relationships, course definition vs offering, embedding decisions, history across terms |
| [architecture/database-schema.md](architecture/database-schema.md) | Per-collection field tables and validation rules |
| [architecture/indexing-strategy.md](architecture/indexing-strategy.md) | Every index, the query it serves, cardinality and write cost |
| [architecture/authentication.md](architecture/authentication.md) | Sessions, cookies, CSRF, lifecycle, revocation, password reset, rejected JWT alternative |
| [architecture/authorization.md](architecture/authorization.md) | Permission matrix, two-layer model, resource-scope rules, worked examples |
| [architecture/security-model.md](architecture/security-model.md) | Threat model, secret management, log redaction, data minimisation |
| [architecture/attendance-rules.md](architecture/attendance-rules.md) | Attendance rule tables, recovery derivations, boundary cases, policy cascade |
| [architecture/assessment-publication.md](architecture/assessment-publication.md) | Definition and result state machines, publication checklist, corrections, aggregation worked example |
| [architecture/caching-strategy.md](architecture/caching-strategy.md) | MongoDB vs Redis decision matrix, key layout, invalidation matrix, TTLs, degraded modes |
| [architecture/observability.md](architecture/observability.md) | Log fields, metric catalogue, health semantics, alerting, shutdown |

### API

| Document | Covers |
| --- | --- |
| [api/endpoints.md](api/endpoints.md) | Endpoint reference by module with permission and scope rules |
| [api/conventions.md](api/conventions.md) | Envelopes, error codes, pagination, sorting, idempotency, versioning |

### Architecture decision records

See [adr/README.md](adr/README.md) for the index. Twelve records, `0001`–`0012`,
all dated 2026-12-13.

### Operations

| Document | Covers |
| --- | --- |
| [operations/deployment.md](operations/deployment.md) | Compose, production overlay, environment variables, proxy, rollout, rollback, scaling, go-live checklist |
| [operations/backup-recovery.md](operations/backup-recovery.md) | Backup schedule, restore verification, honest RPO/RTO, disaster-recovery runbook |
| [operations/testing.md](operations/testing.md) | Test layers, transactional MongoDB, how to add a test, synthetic-data policy, acceptance mapping |
| [operations/runbook.md](operations/runbook.md) | Seven incident playbooks with diagnosis and mitigation |

### Project

| Document | Covers |
| --- | --- |
| [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md) | What is missing, what is unverified, accepted debt |
| [CHANGELOG.md](CHANGELOG.md) | Release history |

## Conventions used in these documents

- **British English** throughout. Dates are ISO-8601. Times are UTC unless stated.
- Monetary values do not appear: the product handles no money.
- "Student", "faculty" and "administrator" name the three roles. "Faculty member"
  refers to a person; "faculty" alone may mean the role or the portal.
- A **course definition** is a reusable subject. A **course offering** is that
  subject taught to one section in one term. These are never used interchangeably.
- Code-derived values are quoted exactly as the code writes them — for example the
  permission string `assessment:result:publish` and the error code
  `ASSESSMENT_NOT_PUBLISHED` — so they can be searched for directly.
