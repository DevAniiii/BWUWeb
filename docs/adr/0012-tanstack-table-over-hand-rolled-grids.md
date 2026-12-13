# 0012 — TanStack Table rather than hand-rolled grids

## Status

Accepted

## Date

2026-12-13

## Context

The product is table-first. The questions a university asks are operational and
comparative: which students are below the requirement, who has not submitted a register,
which assessments still have ungraded rows, what changed on this record and when. The
answer is almost always a dense, sorted, filterable table of people or records.

The front end is a Next.js 16 App Router application with TypeScript in strict mode,
Tailwind CSS v4, TanStack Query v5 for server state, React Hook Form with Zod for forms,
and Radix UI with Lucide icons. TanStack Table v9 is already a declared dependency.

The tables this product needs share properties that a general-purpose grid component does
not assume:

- **They are server-paginated.** Page size is capped at 200, `total` is a real count, and
  `sortBy` is validated against a per-endpoint allow-list. The client cannot sort or filter
  the whole collection locally because it never has it.
- **They are dense.** A roster can be 60–200 rows of enrolment number, name, section and
  status. A shortage report can be thousands of rows paged 200 at a time. Row height and
  column count matter for scan-ability.
- **They have inline editing where it is safe.** The marks grid and the attendance roster
  are edited in place, with `version` and `expectedVersion` guarding a concurrent edit.
- **They must be keyboard-navigable.** A faculty member marking a roster on a tablet or a
  laptop should be able to move down a column with the keyboard, and WCAG 2.2 AA is a
  commitment.
- **They must be usable on a phone.** Attendance is marked on a phone in a classroom; a
  desktop-width table is not acceptable. See
  [../product/information-architecture.md](../product/information-architecture.md).

## Decision

Use **TanStack Table v9** for the product's tables, configured per screen, with
**TanStack Query v5** owning server state.

| Concern | Decision |
| --- | --- |
| Table engine | TanStack Table v9 — headless, so the markup and styling are ours |
| Server state | TanStack Query v5: caching, background refetch, mutation invalidation, optimistic updates |
| Pagination | Server-side, driven by `meta.pagination`; the table is told `pageCount`, it does not compute it |
| Sorting | Server-side, driven by the per-endpoint `sortBy` allow-list; the table is told which fields are sortable |
| Filtering | Server-side, from the contract's typed filters. The table does not filter locally. |
| Row selection | TanStack Table's selection model, for bulk actions such as enrolling a set of students |
| Column visibility and ordering | TanStack Table's column models, persisted per screen where it helps |
| Styling | Tailwind utilities over our own components; no bundled theme |
| Forms inside cells | React Hook Form with the shared Zod schema, so the client validates with the same schema the API uses |

Headless is the operative property: TanStack Table computes models (sorting, filtering,
selection, pagination, column sizing, visibility and grouping) and renders nothing. The
markup, styling and accessibility attributes are ours, which is what allows one engine to
serve a dense administrator table, an editable marks grid and a mobile roster card list.

## Consequences

### Positive

- **One engine, many table shapes.** The administrator student list, the shortage report,
  the marks grid, the attendance roster, the audit log and the permission picker all use
  the same table primitives, so behaviour such as selection, keyboard navigation and empty
  states is consistent.
- **Headless means the design system is not compromised.** No third-party theme to fight,
  no CSS specificity war, and no wrapper to unpick when the design tokens change. The
  token summary in the information architecture is expressible directly.
- **Server-side pagination is the natural mode.** Because the table is told `pageCount` and
  `manualPagination`, there is no temptation to fetch everything and slice it — which the
  API would refuse anyway at `pageSize` 200.
- **The same Zod schema validates in both places.** A cell's inline editor uses the shared
  contract schema, so a mark above the maximum is rejected before the request and again by
  the API. The client cannot be more permissive than the server.
- **Selection and bulk actions are built in.** Enrolling a set of students, dropping
  enrolments or publishing a set of announcements all need a stable selection model.
- **Types flow from the contract schemas.** The column definitions are typed against the
  DTO inferred from the shared Zod schema, so a renamed response field is a compile error
  in the table definition.
- **Accessibility is achievable.** Because the markup is ours, roles, `aria-sort`,
  `aria-rowcount`, focus management and keyboard navigation can be implemented properly
  rather than inherited from a grid that assumed mouse input.
- **No new dependency.** It is already declared.

### Negative

- **Headless means more code than a component library.** A working table needs column
  definitions, a header, a body, pagination controls, an empty state, a loading skeleton
  and an error state. A batteries-included grid would give all of that for free; the trade
  is control over markup and behaviour.
- **The team must understand the model.** TanStack Table's row and column model objects,
  and the distinction between `data` and the model output, are a learning curve. Passing
  the model's rows where `data` is expected is a common mistake.
- **Virtualisation is a separate concern.** A table with thousands of rows needs
  virtualisation, and TanStack Table does not virtualise by itself. The product's tables are
  server-paginated at 200 rows, so this is deliberately not needed — but a future
  "show all" view would require adding it.
- **Two caching layers can be confused.** TanStack Query caches server state; TanStack
  Table models client-side view state. Mixing them — for example letting the table sort a
  cached page — produces a correct-looking but wrongly ordered result. The rule is that
  sorting and filtering are always server-side.
- **The table's own state must be synchronised with the URL.** `page`, `sortBy`, `sortDir`
  and filters belong in the query string so a view is shareable and the back button works.
  That synchronisation is code we own.
- **An editing grid is still the hardest screen in the product.** Optimistic concurrency,
  partial saves, per-row rejection and keyboard navigation are all application concerns
  that no table engine solves. TanStack Table provides the models; the behaviour is ours.

## Alternatives considered and why rejected

### A batteries-included data grid (AG Grid, MUI Data Grid, Handsontable)

Rejected. Each brings its own theme to fight, a large bundle, and a licensing question for
the enterprise features the product actually needs — virtualisation, column pinning, Excel
export and range selection. More fundamentally, they render their own DOM, so the design
system's compact table density, hairline borders and restrained accent would be expressed
through overrides rather than directly, and the accessibility behaviour would be theirs
rather than something we can commit to at WCAG 2.2 AA.

### Hand-rolled tables with `map` over the rows

Rejected. It looks cheaper for the first table and becomes the most expensive option by the
third. Sorting, selection, column visibility, keyboard navigation, `aria-sort`, empty and
loading states and focus management are each small and each get implemented slightly
differently on every screen. It also makes consistent behaviour impossible to guarantee,
which matters most for the two screens where a mistake changes an academic record.

### TanStack Table for display plus a separate library for the editable grid

Rejected. The marks grid and the attendance roster *are* tables: they need the same
pagination, the same selection, the same column model and the same keyboard navigation,
with a cell that happens to be an editable control. Introducing a second engine would
duplicate the column definitions and produce two different keyboard behaviours on adjacent
screens.

### Tables rendered on the server as HTML

Rejected. It fits the Next.js App Router naturally, and it would reduce the client bundle,
but every interaction — paging, sorting, inline editing, selection — becomes a navigation
or a form post, which is a poor fit for the marks grid and the roster where a faculty
member edits many rows in one sitting. It would also duplicate validation between an HTML
form path and the API.

### Building a thin wrapper around the table and calling it a design-system component

This is partially what is being done: a shared table component with the product's density,
borders and empty states wraps TanStack Table. The alternative rejected is writing that
wrapper *without* a table engine underneath, which is the hand-rolled option above.

### Client-side sorting and filtering over a fully loaded collection

Rejected, and it is not merely a preference: the API caps `pageSize` at 200 and the
collection can contain tens of thousands of students. A client that loaded everything would
be a denial-of-service against itself, and client-side sorting would disagree with the
server's tie-breaking on equal keys — producing a list whose order changes when a user
pages.
