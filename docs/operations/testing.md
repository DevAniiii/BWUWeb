# Testing

**Status:** the existing tests and the declared test scripts are **verified**. The
integration and E2E suites, the `@ams/e2e` package and `packages/ui` are **design intent** —
`apps/e2e` and `packages/ui` do not exist, and `apps/api/vitest.config.ts` (which
`apps/api/tsconfig.json` includes and which the `test:unit` / `test:integration` scripts
require) is missing.

## 1. What exists today

| Artefact | Status | Notes |
| --- | --- | --- |
| `packages/domain/src/attendance.test.ts` | **Exists**, 203 lines | Attendance arithmetic, policy variation, percentages, recovery bounds and their exactness, standing, boundaries, tally summation |
| `packages/domain/src/assessment.test.ts` | **Exists**, 377 lines | Aggregation, `not_graded` exclusion, decided absences, best-of selection and its interaction with missing work, publication filtering, rounding modes, `validateMark`, `findComponentForType` |
| `packages/contracts/src/common/permissions.test.ts` | **Exists**, 173 lines | Catalogue completeness, grouping, resolution precedence, revocation precedence, unknown-string rejection, pagination metadata, `computePercentage`, password policy, error-code status coverage |
| `packages/contracts/vitest.config.ts` | Exists | — |
| `packages/domain/vitest.config.ts` | Exists | — |
| `apps/api/vitest.config.ts` | **Missing** | `apps/api/tsconfig.json` includes it and `test:unit` / `test:integration` reference vitest projects, so both scripts currently fail |
| `apps/api` unit and integration tests | **None found** | — |
| `apps/web` | Does not exist | `pnpm test` includes `--filter @ams/web test`, which therefore fails |
| `apps/e2e`, `playwright.config.ts` | Do not exist | `pnpm test:e2e` filters `@ams/e2e`, which does not exist. `infrastructure/docker/Dockerfile.api` also copies `apps/e2e/package.json` and `packages/ui/package.json`, so the API image build fails until those packages exist |

**The total is three test files, roughly 750 lines, all in `packages/`.** Everything that
matters most — sessions, authorisation, scope enforcement, cache invalidation, publication,
imports — is currently untested. This is the largest quality gap in the project and it is
recorded in [KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).

## 2. Test layers and what each must cover

```mermaid
flowchart TD
    U["<b>Unit</b> — Vitest, no I/O<br/>packages/domain, packages/contracts,<br/>pure functions in apps/api"]
    I["<b>Integration</b> — Vitest + supertest<br/>+ a real MongoDB (transactional)<br/>one API process, real middleware"]
    E["<b>End-to-end</b> — Playwright<br/>browser → nginx → web → api → data"]

    U --> I --> E
```

### Unit — what it covers

- Pure domain rules: attendance arithmetic, recovery formulae, standing; internal-total
  aggregation, best-of selection, missing-mark treatment, rounding.
- Contract schemas and refinements: cross-field rules, enum membership, bounds, password
  policy, pagination metadata.
- Pure functions in `apps/api`: cache key construction and TTL jitter, CSRF derivation and
  constant-time comparison, Argon2 PHC parameter parsing and `needsRehash`, error
  translation from driver errors, request-id sanitisation, the rate-limit counter algorithm
  against a memory store.

### Unit — what it must **not** try to cover

- Anything requiring a database, Redis or a clock. If a test needs a Mongo connection it is
  an integration test.
- Session lifetime behaviour, which needs a controllable clock and a real store.
- Anything about HTTP status codes or envelope shapes. Those belong to integration tests,
  where the real middleware chain runs.

### Integration — what it covers

- The real Express middleware chain: request id, Helmet and CSP headers, CORS allow-list,
  body limits, rate limiting, idempotency, validation, session resolution, permission and
  scope guards, the error handler, the success envelope.
- Every route's status code and error code for the failure cases that matter:
  `UNAUTHENTICATED`, `SESSION_EXPIRED`, `PERMISSION_DENIED`, `SCOPE_DENIED`,
  `VALIDATION_FAILED`, `CONFLICT` on `expectedVersion`, `RECORD_LOCKED`,
  `ASSESSMENT_NOT_PUBLISHED`, `DUPLICATE_RECORD`, `RATE_LIMITED`, `DEPENDENCY_UNAVAILABLE`.
- Multi-document writes inside a transaction, including the rollback when a later step
  fails.
- Unique-index enforcement, by driving two concurrent requests rather than by asserting on
  the index declaration.
- The cache path: an invalidation bump makes the next read a miss; a `revalidate` failure
  discards an entry; a Redis outage produces a degraded read rather than a failure.
- The publication guard end to end: publish, warm the cache, withdraw, read as a student,
  assert the mark is absent.
- Idempotent replay: the same key returns the recorded response and does not apply the
  change twice; the same key with a different body returns `IDEMPOTENCY_KEY_REUSED`.

### Integration — what it must **not** try to cover

- Browser behaviour. A validation error's field mapping is asserted here; that the form
  highlights the right control is a component or E2E concern.
- Visual layout, responsiveness and accessibility. Those are Playwright and manual checks.
- Load and latency. A test that asserts a millisecond budget against `mongodb-memory-server`
  measures the test harness, not the product.

### End-to-end — what it covers

The flows in [../product/user-journeys.md](../product/user-journeys.md), driven through a
real browser against the Compose stack: signing in, marking and submitting a roster,
entering and publishing marks, a student reading published marks, a shortage flow, an
administrator enrolling a section, a CSV import with row errors, a correction request and
its approval, and an audit-trail investigation. Plus the cross-cutting checks a mobile
view and WCAG 2.2 AA require (keyboard traversal, focus visibility, status not conveyed by
colour alone).

### End-to-end — what it must **not** try to cover

- Every permutation of a form. E2E is the most expensive layer; it covers the flows that
  would be catastrophic to break, not every branch.
- Redis or MongoDB failure injection. Those are integration tests, where the failure can be
  simulated deterministically.

## 3. Running the suites

```bash
pnpm test               # contracts + api + web (web does not exist yet)
pnpm test:unit          # apps/api only, vitest project "unit"
pnpm test:integration   # apps/api only, vitest project "integration"
pnpm test:e2e           # @ams/e2e package (does not exist yet)
pnpm test:e2e:install   # Playwright browsers
pnpm verify             # typecheck && lint && test && build
```

A single package:

```bash
pnpm --filter @ams/domain test
pnpm --filter @ams/contracts test
pnpm --filter @ams/contracts test:watch
```

`pnpm verify` is the gate that should run in CI and before a release. Note the current
blockers: `pnpm test` includes a filter for a package that does not exist, and
`test:unit` / `test:integration` need `apps/api/vitest.config.ts`.

## 4. How integration tests obtain a transactional MongoDB

Transactions are the reason the local stack runs a replica set at all: `connectMongo` issues
`{ hello: 1 }` and treats a deployment as transactional only when it reports a `setName`
(verified in `apps/api/src/infra/mongo.ts`). A standalone `mongod` therefore silently
downgrades `withTransaction` to "run the work without a transaction, and warn".

Three options, in order of preference:

### Option 1 — a single-node replica set via `mongodb-memory-server` (recommended)

`mongodb-memory-server` is already a devDependency of `apps/api`. It can start a **replica
set** (`MongoMemoryReplSet`), which gives genuine transaction support without requiring a
running stack.

```typescript
// apps/api/test/harness.ts  (design intent)
import { MongoMemoryReplSet } from "mongodb-memory-server";

let replSet: MongoMemoryReplSet;

export async function startTestMongo(): Promise<string> {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await replSet.waitUntilRunning();
  return replSet.getUri();
}

export async function stopTestMongo(): Promise<void> {
  await replSet?.stop();
}
```

Properties this must have:

1. **A replica set of one member, not a standalone.** A standalone silently disables the
   transaction path, and integration tests would then pass while production behaviour is
   untested. Assert `context.supportsTransactions === true` in a setup hook, so a
   misconfigured harness fails loudly rather than quietly weakening every test.
2. **A unique database name per test file or per worker**, so files can run in parallel
   without one truncating another's data.
3. **Clean state enforced, not assumed.** Either drop the database between tests, or connect
   with `MONGODB_TRANSACTIONS` semantics and wrap each test in a transaction that is always
   rolled back. The latter is faster and is the reason transactions are worth having in
   tests at all.
4. **Indexes created in setup.** Unique-index tests are meaningless without them; call the
   same index-creation routine the deployment uses, so the test and production index sets
   cannot drift.
5. **A single shared instance per worker.** Starting a replica set per test file is slow
   enough to discourage running the suite.
6. **`mongodb-memory-server` is already listed in `onlyBuiltDependencies`** in
   `pnpm-workspace.yaml`, so its download script runs on install.

### Option 2 — the Compose stack's MongoDB

Set `MONGODB_URI` to the Compose Mongo (which is already an `rs0` replica set) and use a
dedicated test database name. Slower to start, and it shares an instance with development
data, so the test database name must be unmistakably distinct and dropped on teardown.

### Option 3 — a standalone `mongod` (not acceptable for integration)

`withTransaction` falls back to no transaction and logs a warning. Tests may pass while
transactional behaviour is untested, which is exactly the failure this section exists to
prevent. Use it only for a quick smoke test and never in CI.

`apps/api/src/infra/mongo.ts` already accepts a `uri` and `dbName` override specifically for
integration tests, so the harness does not need to fake configuration.

### Redis in integration tests

Use `MemoryStore` (`apps/api/src/infra/cache/memory-store.ts`), which is a faithful
implementation of the `KeyValueStore` contract including TTLs, `SET NX` and `GETDEL`. Two
requirements:

1. **Test the degraded path deliberately.** `MemoryStore.available` is always true, so a
   Redis outage must be simulated with a store whose `available` is false, and the test must
   assert that authenticated routes return 503 rather than falling back to anonymous.
2. **Do not use `MemorySessionStore` to test session behaviour in production mode.** It is
   the documented test-only implementation and the application is meant to refuse it outside
   `NODE_ENV=test`; using it in a test that also claims to verify production behaviour is
   contradictory.

## 5. How to write a new test

### A unit test for a domain rule

```typescript
// packages/domain/src/attendance.test.ts — existing style to follow
import { describe, expect, it } from "vitest";
import { DEFAULT_ATTENDANCE_POLICY } from "@ams/contracts";
import { attendanceRecovery, type AttendanceTally } from "./attendance.js";

const tally = (partial: Partial<AttendanceTally>): AttendanceTally => ({
  present: 0, absent: 0, late: 0, excused: 0, cancelled: 0, ...partial,
});

describe("attendanceRecovery", () => {
  it("verifies the recovery bound is exact at the boundary", () => {
    const { classesNeededToRecover: needed = 0 } =
      attendanceRecovery(tally({ present: 60, absent: 40 }), DEFAULT_ATTENDANCE_POLICY);
    expect((60 + needed) / (100 + needed)).toBeGreaterThanOrEqual(0.75);
    expect((60 + needed - 1) / (100 + needed - 1)).toBeLessThan(0.75);
  });
});
```

Patterns the existing suite already demonstrates and a new test should follow:

- **A local factory** rather than a fixture file, so each test states only what it varies.
- **Assert the property, not the implementation.** The recovery test above asserts that the
  bound is *minimal and exact*, which would still catch a regression if the formula were
  rewritten differently.
- **Name the boundary being protected** in the test name ("returns null, not zero, when no
  class has been conducted"), so a failure explains itself.
- **Assert the counter-case.** Every "returns X" test should have a neighbour that asserts
  the wrong behaviour is rejected, which is how the existing `validateMark` tests are written.

### An integration test for an endpoint

```typescript
// apps/api/src/modules/attendance/__tests__/submit-roster.test.ts  (design intent)
import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { buildTestApp, startTestMongo, seedSynthetic } from "../../../test/harness.js";

describe("PUT /api/v1/attendance/sessions/:id/records", () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>;
  let fixture: Awaited<ReturnType<typeof seedSynthetic>>;

  beforeEach(async () => {
    fixture = await seedSynthetic();
    app = await buildTestApp();
  });

  it("returns CONFLICT when expectedVersion is stale", async () => {
    const res = await request(app)
      .put(`/api/v1/attendance/sessions/${fixture.sessionId}/records`)
      .set("Cookie", fixture.facultyCookie)
      .set("x-csrf-token", fixture.facultyCsrf)
      .send({
        mode: "submit",
        expectedVersion: 99,               // deliberately stale
        records: [{ studentUserId: fixture.studentIds[0], status: "present" }],
      });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
  });
});
```

Checklist for every integration test:

- [ ] The app is built by the real composition function, so the real middleware chain runs
- [ ] Authentication comes from a real sign-in or a real session record, not a faked `req.auth`
- [ ] CSRF is sent, so a test that omits it fails for the right reason
- [ ] The assertion is on `error.code`, not on `error.message`
- [ ] A happy-path test and at least one failure test exist for each route
- [ ] If the route is scoped, there is a test that is refused for the *right* reason —
      `SCOPE_DENIED` for a record outside the caller's offerings, not `PERMISSION_DENIED`
- [ ] If the route mutates, there is a test that a second identical request with the same
      `idempotency-key` does not apply the change twice
- [ ] If the route is cached, there is a test that the mutation invalidates it
- [ ] No test depends on another test's state or on execution order
- [ ] No test asserts on wall-clock time; inject a clock or pass instants explicitly

### An E2E test

Follow the journey structure in [../product/user-journeys.md](../product/user-journeys.md):
sign in as the right role, perform the flow through the UI, assert on what the user can
observe, and assert the negative case (a student still cannot see an unpublished mark after
the page has been reloaded).

## 6. Synthetic-data policy

**No real student data may enter the repository, a fixture, a seed, a screenshot or a test
database.** This is a hard rule, not a preference.

| Rule | Detail |
| --- | --- |
| Fixtures are synthetic | Names, enrolment numbers, email addresses and guardian contacts are invented. Use obviously fake domains (`@example.edu`) and obviously fake identifiers |
| Never copy from production | Not even one record, not even "temporarily", not even with the name changed |
| Seed data is synthetic and marked as such | A `pnpm seed` dataset must be recognisable as fabricated and must be safe to delete |
| No real data in a screenshot or a bug report | Redact before attaching |
| Test databases are disposable | Dropped or reset; never pointed at a production URI. The backup/restore scripts guard against a production-looking target; tests must too |
| Credentials in fixtures are throwaway | A seeded password must be unusable anywhere else, and the seed must not create a bootstrap administrator with a credential committed to the repository |

`ALLOW_DESTRUCTIVE_SCRIPTS` (default false, true in the local Compose stack) exists so that
a seed or reset script can refuse to run against a production configuration. Any destructive
script must check it, and must additionally refuse when `NODE_ENV=production`.

The `student_profiles` schema deliberately omits a national identifier, address, category
and bank details (see [database-schema.md](../architecture/database-schema.md) §3.2), which
means a leaked fixture cannot leak those fields either. Data minimisation and test safety
point the same way.

## 7. Acceptance-criteria coverage

The table maps each commitment in the project brief to the tests or manual checks that
evidence it. **Nothing below is currently covered by an automated test**, because no test
targets the API, the cache, the session store or the front end. "Planned" means the test
does not exist.

| # | Commitment | Evidence required | Status |
| --- | --- | --- | --- |
| 1 | Server-side Redis sessions with an `HttpOnly` cookie; `tokenVersion` revokes all sessions | Integration: sign in, assert cookie flags; bump `tokenVersion`, assert the next request returns `SESSION_INVALID`; assert a Redis outage returns 503 | **Planned.** `MemorySessionStore` logic is unpinned by any test |
| 2 | Argon2id with m=19456, t=2, p=1, outputLen 32; PHC-based `needsRehash` | Unit: hash and verify; parse a PHC string; assert a weaker parameter set reports `needsRehash` | **Planned.** `password.ts` has no test |
| 3 | MongoDB is the authoritative store | Integration: flush Redis, assert every derived figure is unchanged and recomputable | **Planned** |
| 4 | Redis is used only for the enumerated workloads | Review + integration: assert no academic collection is written to Redis | **Manual review.** Not mechanically checkable |
| 5 | Two-level versioned cache keys; `INCR` invalidation; ±10 % jitter; single-flight; publication `revalidate` | Unit: key layout, `ttlWithJitter` bounds, `mergeInvalidationPlans`. Integration: a mutation makes the next read a miss; a `revalidate` failure discards an entry | **Planned.** `cache.ts` has no test |
| 6 | Attendance arithmetic: cancelled excluded, `lateCountsAsPresent`, `excusedExcludedFromConducted`, minimum never hard-coded, overall = Σattended/Σconducted, `null` not 0, exact recovery bounds | Unit tests | **Covered** — `attendance.test.ts`, including the exactness of both bounds and all four boundary cases |
| 7 | Assessment aggregation: scheme-driven; `not_graded` never zero; `bestOfCount` by ratio; drop allowance consumed by decided absences first; configurable rounding | Unit tests | **Covered** — `assessment.test.ts`, including the best-of/missing interaction and all three rounding modes |
| 8 | Publication workflow: `draft → published → archived`; four result statuses; `acknowledgeIncomplete`; administrator-only withdrawal with a reason; immutable revisions | Unit: state transitions rejected. Integration: publish, warm the cache, withdraw, read as a student and assert the mark is absent | **Planned** for the workflow and the endpoints; the aggregation half is covered |
| 9 | Durable jobs in MongoDB with a lease; ordinary submissions synchronous | Integration: claim a job atomically from two workers, assert only one wins; expire a lease and assert recovery; assert an attendance submission is committed before the response returns | **Planned** |
| 10 | Granular permission strings with role defaults and overrides; revocation wins; two layers, scope in services | Unit: `resolvePermissions` precedence. Integration: `PERMISSION_DENIED` versus `SCOPE_DENIED` on the same route for two callers | **Partly covered.** Resolution precedence is covered by `permissions.test.ts`; the scope layer, which is the part most likely to be wrong, is **planned** |
| 11 | `/api/v1`; single success and error envelopes; 26 error codes with fixed statuses; server pagination; sort allow-lists; idempotency; `x-request-id`; OpenAPI 3.1 at `/openapi.json` and `/docs` | Unit: every code has a 2xx–5xx status. Integration: envelope shape, pagination metadata, `Retry-After`, an invalid `sortBy` rejected | **Partly covered.** The error-code status table is covered; every endpoint assertion is **planned**; OpenAPI generation is **not implemented** |
| 12 | Append-only audit log with a fixed action catalogue, field-level diff, reason, `requestId`, IP and UA; credentials redacted | Unit: catalogue uniqueness and label coverage. Integration: a mutation writes one entry with the expected fields; no update or delete route exists | **Planned**, beyond the catalogue's existence |
| 13 | Course definition versus course offering; all records reference the offering; hierarchy department → programme → year → term → batch → section; archive not delete | Integration: the same subject in two sections with independent registers and marks; a course title change reflected in both offerings | **Planned.** This is the central modelling decision and has no test |
| 14 | The collection set, and unique indexes as the final protection | Integration: assert every declared collection exists; attempt a duplicate for each unique index and assert `DUPLICATE_RECORD`; assert real MongoDB rejects it too | **Planned** |
| 15 | Optimistic concurrency on sessions, records and results | Integration: a stale `expectedVersion` returns `CONFLICT`; a matching one succeeds | **Planned** |
| 16 | Legacy preserved verbatim under `legacy/bwuweb-portal/`, outside the pnpm workspace, never built | Manual: `pnpm-workspace.yaml` globs are `apps/*` and `packages/*`; CI does not reference `legacy/` | **Verified by inspection**, not by a test |
| 17 | Helmet with a strict CSP; CORS allow-list with wildcard rejected in production; bounded body and uploads; `sanitizeFilter` and `strictQuery`; Zod allow-lists; redaction; dependency audit; synthetic data only | Unit: `parseEnv` rejects a production wildcard, the dev secret and a non-secure cookie. Integration: CSP and CORS headers; a 2 MiB body returns 413; `{"email":{"$gt":""}}` does not authenticate | **Planned.** No environment-refinement test exists |
| 18 | Pino JSON logs with correlation; Prometheus metrics; `/health` and `/health/ready`; graceful shutdown | Unit: metric registration and label names. Integration: `x-request-id` echoed; `/health/ready` returns 503 with MongoDB down; `SIGTERM` drains in-flight requests | **Planned** |
| 19 | Compose with a single-node replica set; Redis `noeviction`; api, worker, web and nginx; production overlay removing data ports; health checks; `.env.example`; seed; index creation; backup and verified-restore scripts; CI | Manual: `docker compose config`, service health, the scripts, the go-live checklist | **Partly verified by inspection.** Compose, nginx, Redis config and the three scripts exist and were read. `docker-compose.prod.yml`, `infrastructure/README.md`, the seed script and the index script do **not** exist, and **no CI workflow could be found** |
| 20 | Performance budgets: p95 read < 300 ms, p95 write < 500 ms, cached dashboard < 80 ms at ~5 000 students / ~200 offerings / ~150 000 attendance records | A benchmark run against a seeded synthetic dataset, recorded with the environment and dataset size | **Not measured.** There is no benchmark harness and no seeded dataset. These are **targets to be measured**, not achieved figures |

### The three highest-value tests to write first

1. **An integration test asserting a stale `expectedVersion` returns `CONFLICT`** and that a
   matching one succeeds. Optimistic concurrency is what prevents two instructors silently
   overwriting each other's register, and it is entirely untested.
2. **An integration test for the scope layer**: `SCOPE_DENIED` for a faculty member reaching
   another offering's session, and `PERMISSION_DENIED` for an account with a revoked
   permission. This is the second layer of authorisation and the most likely place for
   broken access control.
3. **An integration test for the publication cache guard**: publish, warm the cache,
   withdraw, then read as a student and assert the mark is absent. This is the one place
   where a cache bug would be an academic-integrity failure rather than a delay.
