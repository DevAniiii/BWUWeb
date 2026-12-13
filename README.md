# University Academic Management System

A full-stack academic management platform for a university: students track their attendance
and internal assessment marks; faculty manage attendance and CT-1, CT-2 and assignment
marks; administrators manage the academic structure, accounts and institutional settings.

Built as a final-year project, with a modular monolith backend and a single Next.js client.

---

## What it does

**Student portal** — dashboard with overall and subject-wise attendance, the subjects below
the requirement and what it would take to recover, published CT-1 / CT-2 / assignment marks
with internal totals, attendance history, announcements, notifications, profile and account
settings.

**Faculty portal** — assigned offerings and rosters, a keyboard-friendly attendance marking
screen with bulk actions and a submit confirmation, a spreadsheet-style marks grid with
per-cell validation, draft saving and publication, course-level reports.

**Administrator portal** — institution overview and workflow queues, student and faculty
accounts, academic structure, academic calendar, courses, offerings, audit trail and
institutional settings.

---

## Stack

| Layer | Choice |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, TanStack Query, Radix primitives |
| Backend | Node 22, Express 5, TypeScript, Zod, Pino |
| Database | MongoDB 8 via Mongoose 9 (authoritative store) |
| Cache / sessions | Redis (sessions, caching, rate limiting, idempotency) |
| Testing | Vitest (unit) |
| Other | pnpm workspaces, Docker Compose, ESLint, Prettier |

---

## Repository layout

```
apps/api              Express API (modular monolith)
apps/web              Next.js client
packages/contracts    Shared Zod schemas, DTOs, permission catalogue
packages/domain       Pure academic rules (attendance + assessment arithmetic)
packages/ui           Shared presentation primitives
packages/config       Shared TypeScript / ESLint / Prettier configuration
docs                  Architecture, API, operations and project documentation
infrastructure        Docker, nginx, backup and restore scripts
legacy                The original single-portal app, archived unmodified
```

---

## Quick start

### 1. Prerequisites

- Node.js 22 or newer
- pnpm 10 (`corepack enable`)
- A MongoDB deployment that is a **replica set** (transactions are used for multi-document
  writes). MongoDB Atlas satisfies this by default. A standalone `mongod` will work but the
  application logs a warning and runs those writes non-atomically.
- A Redis instance (Redis Cloud, or `docker compose up redis`).

### 2. Install

```bash
pnpm install
```

### 3. Configure

```bash
cp .env.example apps/api/.env                    # fill in MONGODB_URI and the Redis settings
cp apps/web/.env.example apps/web/.env.local     # points the Next proxy at the API
```

`.env.example` documents every variable the API reads, with its default and accepted range;
the schema in `apps/api/src/config/env.ts` is the authority if the two ever disagree.

Create the SESSION_SECRET with `openssl rand -base64 48`.

### 4. Create indexes and seed demonstration data

```bash
pnpm --filter @ams/api db:indexes
pnpm --filter @ams/api seed -- --reset --students 180 --weeks 8
```

The seeder prints the demonstration sign-in credentials. Every seeded account shares one
password and **all data is synthetic** — invented names, invented enrolment numbers, no real
student information.

### 5. Run

```bash
pnpm dev            # API on :4000, web on :3000
```

Open <http://127.0.0.1:3000>.

---

## Demonstration accounts

The seeder prints the exact addresses, which follow these patterns:

| Role | Identifier | Password |
|---|---|---|
| Administrator | `registrar@nit-northfield.example.edu` | printed by the seeder |
| Faculty | `cse-0@nit-northfield.example.edu` | printed by the seeder |
| Student | `btcs.btcs230001@student.nit-northfield.example.edu` | printed by the seeder |

Sign-in also accepts an enrolment number or an employee code instead of an email address.

---

## Scripts

| Command | Purpose |
|---|---|
| `pnpm dev` | Run the API and the web client together |
| `pnpm build` | Build contracts → ui → domain → api → web |
| `pnpm typecheck` | Type-check every package |
| `pnpm lint` | Lint every package |
| `pnpm test` | Unit tests for contracts, domain and API |
| `pnpm --filter @ams/api seed` | Seed synthetic academic data |
| `pnpm --filter @ams/api db:indexes` | Create the declared indexes |
| `pnpm docker:up` | Start MongoDB (as a replica set), Redis, the API and the web client |

---

## Documentation

| Document | Contents |
|---|---|
| [`docs/README.md`](docs/README.md) | Documentation index |
| [`docs/KNOWN-LIMITATIONS.md`](docs/KNOWN-LIMITATIONS.md) | What works, what does not, and what was verified by execution |
| [`docs/architecture/`](docs/architecture) | System architecture, domain model, database schema, caching, security |
| [`docs/adr/`](docs/adr) | Architecture decision records with rejected alternatives |
| [`docs/api/`](docs/api) | Endpoint reference and API conventions |
| [`docs/operations/`](docs/operations) | Deployment, testing, backup and recovery |

The running API serves an interactive reference at `/docs` and the OpenAPI 3.1 document at
`/api/v1/openapi.json`, generated from the same Zod schemas the API validates with.

---

## Design notes

The interface deliberately avoids the current default look of generated dashboards: no
gradients, no glass panels, no oversized headings, no card grids standing in for tables.
Surfaces are neutral, borders are hairlines, one restrained accent carries interaction
state, and figures use tabular numerals so columns align. Information that belongs in a table
is in a table; status is always a glyph plus a label rather than colour alone.

Two rules in the academic logic are worth knowing before reading the code:

- **A cancelled class is a property of the session, not of a student.** It is excluded from
  every denominator, because no class took place.
- **A missing mark is never a zero.** `not_graded` means the work has not been assessed;
  `absent` and `not_submitted` are decisions. They render differently and are weighted
  differently.
