# 0011 — Permission strings rather than role checks

## Status

Accepted

## Date

2026-12-13

## Context

The product has three roles — student, faculty, administrator — which is the smallest
authority model that can be written down, and the one a first implementation reaches for:
`if (user.role === "admin")`.

It does not survive contact with a real institution. Among the cases that arise
immediately:

- Departments differ in who may publish internal assessments. In one, the subject
  coordinator publishes; in another, only the head of department.
- A registrar needs read-only access to attendance but must not be able to record it.
- A faculty member who is also a programme coordinator needs announcement management
  without account management.
- An examination cell needs to correct published marks but not to define assessments.
- One individual must be temporarily stripped of a capability — because of a dispute,
  an investigation, or a handover — without inventing a new role for them.

A role check also conflates two different questions. "May this account attempt to publish
an assessment?" is a capability question with one answer per account. "May this account
publish *this* assessment?" is a resource question that depends on which offering the
assessment belongs to. A route guard that checks `role === "faculty"` answers neither
properly, and it is where the classic broken-access-control bug lives: the guard passes,
and the service then trusts a client-supplied identifier.

## Decision

Authorise every operation against a **granular permission string** of the form
`resource:action`, with role as only the default bundle of permissions. Enforce **two
layers**, both required.

The catalogue is `PERMISSIONS` in `packages/contracts/src/common/permissions.ts` — **40
permissions** across nine groups — with `PERMISSION_CATALOGUE` supplying the label,
group and description, and `DEFAULT_ROLE_PERMISSIONS` supplying the bundles
(student 7, faculty 23, administrator all 40).

Resolution precedence, implemented by `resolvePermissions`:

```
role bundle  →  institutional role overrides  →  per-account grants  →  per-account revocations
```

with two rules that matter: **a revocation always wins**, and **unknown strings are
ignored rather than trusted**.

The two layers:

| Layer | Question | Enforced where | Failure code |
| --- | --- | --- | --- |
| 1 — Permission | May this account attempt this kind of action? | Route guard, after the session is resolved | `PERMISSION_DENIED` (403) |
| 2 — Resource scope | …on this specific offering, student or section? | **In the service**, after the route guard | `SCOPE_DENIED` (403) |

Supporting decisions:

- **The resolved set is stored in the session record** and returned to the client, so the
  client never re-derives authorisation logic. It uses it only to decide what to render.
- **`SCOPE_DENIED` and `PERMISSION_DENIED` are distinct codes** with the same status, so
  the logs distinguish a misconfiguration from an intrusion attempt and the client can
  distinguish "ask an administrator" from "this is not your record".
- **A scope denial is deliberately vague** ("You do not have access to this record"), so an
  unauthorised caller cannot use the API to confirm that a record exists.
- **The administrator bundle is `PERMISSIONS` itself**, so a newly added permission cannot
  be silently omitted from the administrator role by oversight. A test asserts this.
- **The permission set is bounded** (`permissionsSchema` caps the array at the catalogue
  size), so a hostile payload cannot smuggle an arbitrarily large array into a session.
- **A permission that is both granted and revoked is rejected** at validation time by
  `permissionOverridesSchema`, so the ambiguity never reaches storage.

## Consequences

### Positive

- **Capabilities can be changed without a deployment.** An institution adjusts a role
  bundle, or grants one individual a capability, through configuration.
- **One individual can be restricted without a new role.** A per-account revocation is a
  first-class operation, which is the practical answer to an investigation or a handover.
- **The two failure modes are distinguishable.** A missing capability and an
  out-of-scope record produce different codes, so an operator can tell a permission
  misconfiguration from an attempt to reach another section's data.
- **Route guards stay simple and auditable.** A guard names the narrowest permission it
  needs, so an over-broad requirement is visible in the route definition rather than buried
  in a service.
- **The scope layer forces the right question.** "…on this record?" cannot be answered from
  a path, so the check has to happen where the record is loaded, which is where the correct
  data is available.
- **Adding a capability is mechanical.** A new permission goes in `PERMISSIONS`, gets a
  catalogue entry and a group, and is automatically in the administrator bundle.
- **The client cannot drift from the server.** It renders from the resolved set the server
  computed, so a client cannot believe it may do something the server will refuse.

### Negative

- **40 permissions is a real cognitive load.** An administrator configuring a role sees a
  long list with no guidance beyond the group and description. Grouping into nine
  categories mitigates this and does not remove it.
- **Layer 2 is easy to forget.** A route guard is visible in a route file; a scope check is
  a line inside a service. Nothing at compile time requires it. This is the single most
  important thing to review on every new endpoint, and it is the reason it is called out
  first in the security review checklist.
- **The scope layer duplicates knowledge about the domain.** "Who may read this student?"
  has different answers for a student (self), a faculty member (enrolled on one of their
  offerings) and an administrator (anyone). Each answer is code that must be maintained,
  and a new role or a new relationship means revisiting all of them.
- **Permission strings are a public contract.** Renaming or removing one is a breaking
  change, and they appear in the session payload, so a client that has cached a resolved
  set across a deploy could reference a string that no longer exists. The catalogue is
  therefore additive-only within a version.
- **The resolved set is frozen at session issue.** A role-bundle change takes effect at the
  next sign-in unless `tokenVersion` is bumped. That is deliberate — an urgent change has a
  mechanism — but it means an administrator can be surprised that a change did not take
  effect immediately.
- **A configuration mistake is a security mistake.** A role bundle that omits a needed
  permission breaks a workflow; one that includes an unnecessary permission widens access.
  Both are only visible in review.
- **Testing the matrix is combinatorial.** Forty permissions against three roles, plus
  overrides and scope rules. The existing tests assert the properties that matter (students
  hold no write permission, a revocation wins over the bundle, an institutional override
  applies) rather than every cell.

## Alternatives considered and why rejected

### `role === "admin"` checks in route guards

Rejected. It cannot express the cases in the context — a registrar with read-only
attendance access, a department that publishes differently — without inventing a role for
each, and every new variation is a code change. It also conflates the capability question
with the resource question, which is how broken access control happens: the guard passes
because the caller is faculty, and the service then acts on an offering the caller has
nothing to do with.

### Role-based access control with more roles

Rejected. It moves the problem rather than solving it: the number of roles grows with the
number of combinations (subject coordinator, head of department, registrar, examination
cell, programme coordinator, faculty lead), and an individual exception still requires a
new role. Role explosion is a well-documented failure mode for exactly this reason.

### Attribute-based access control with a policy engine

Rejected for this release. A general policy engine (Rego, Cedar or similar) would express
every rule in the context, at the cost of a new language to learn, a policy bundle to
version and deploy, a policy evaluation on every request, and a debugging story in which
the answer to "why was this denied?" lives in a policy document rather than in the
service. The rules here are bounded and stable enough that explicit code is clearer. The
right time to reconsider is when the scope rules become numerous or institution-specific —
neither of which is true yet.

### Permissions only, with no scope layer

Rejected outright. It is the classic broken-access-control bug: a faculty member holds
`attendance:record:write`, so they could write to *any* offering's session. The permission
system cannot answer the resource question because it does not know which record the
request concerns.

### Scope checks in route guards

Rejected. A route guard has the path and the query, not the record. Determining the
offering for a session requires loading the session, and putting that load in a guard
either duplicates the service's query or forces the guard to know about every resource
type. The check belongs where the record is loaded.

### Encoding the scope in the permission string (for example `attendance:record:write:own`)

Rejected. It cannot express a resource relationship. "Own" works for a student reading
their own attendance; it does not express "a faculty member assigned to the offering that
owns this session", which is a join rather than a scope modifier. It also multiplies the
catalogue.

### A per-account permission denylist only

Rejected as the primary mechanism, though a denylist is used as the per-account
revocation. A denylist alone means the default is "everything", which is the wrong default
for an academic system: a new capability would be granted to every account until someone
remembered to deny it.

### Storing only role on the session and resolving permissions per request

Rejected. Resolving on every request adds a lookup to the hottest path and makes the
resolved set — which the client needs in order to render — unavailable without a second
call. Storing it also means the client and the server cannot disagree, which is the
property that makes `hasPermission` safe to use for rendering. The staleness this
introduces is bounded and has an explicit remedy.
