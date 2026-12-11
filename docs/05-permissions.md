# 05 — Permission and role matrix

**Source:** PART 9 (roles and permissions), PART 2 (user types), PART 12/19/20 (permissions tied to
modules).
**Related:** implementation in `02-architecture.md`, proof of isolation in `04-security.md`, tables in
`03-database.md`.

---

## 1. The model

A permission here is a **key** (such as `tickets.assign`) plus a **role** that holds it plus a
**data scope** that decides which rows it sees.

```
Effective Permission(user) =
    Permissions(Role(membership))         ← what is allowed
  ∩ DataScope(Role, membership)           ← on which rows
  ∩ Organization(membership)              ← inside which company
```

All three must hold together. A user with `tickets.view` but the wrong company gets zero results. A
user with the permission in the right company but the "my tickets" scope sees only their own tickets.

**A governing principle:** the backend is the only judge. The frontend hides what is not allowed, but
hiding is a usability improvement, not protection (USR-20, PROC-09).

---

## 2. The permission catalogue

78 permissions: 65 inside the organization (11 resources), 7 for the portal and 6 for the platform.
Every key has the shape `resource.action`.

### 2.1 Users and membership

| Key | Meaning | Owner | Admin | Manager | Agent | Customer |
|-----|---------|:-----:|:-----:|:-------:|:-----:|:--------:|
| `users.view` | see the user list and profiles | yes | yes | yes | no | no |
| `users.create` | add a user directly | yes | yes | no | no | no |
| `users.update` | edit a user's details | yes | yes | no | no | no |
| `users.deactivate` | deactivate or reactivate | yes | yes | no | no | no |
| `users.invite` | send and revoke invitations | yes | yes | no | no | no |
| `users.role.assign` | change a user's role | yes | yes | no | no | no |
| `users.department.assign` | assign a user to a department | yes | yes | yes | no | no |
| `users.activity.view` | see a user's activity | yes | yes | yes | no | no |
| `memberships.view` | see the company members | yes | yes | yes | yes | no |

### 2.2 Roles and permissions

| Key | Meaning | Owner | Admin | Manager | Agent | Customer |
|-----|---------|:-----:|:-----:|:-------:|:-----:|:--------:|
| `roles.view` | see roles | yes | yes | yes | no | no |
| `roles.create` | create a custom role | yes | yes | no | no | no |
| `roles.update` | edit a custom role | yes | yes | no | no | no |
| `roles.delete` | delete an unused custom role | yes | yes | no | no | no |
| `permissions.view` | see the permission catalogue | yes | yes | no | no | no |

### 2.3 Departments

| Key | Meaning | Owner | Admin | Manager | Agent | Customer |
|-----|---------|:-----:|:-----:|:-------:|:-----:|:--------:|
| `departments.view` | see departments | yes | yes | yes | yes | no |
| `departments.create` | create a department | yes | yes | no | no | no |
| `departments.update` | edit a department | yes | yes | yes | no | no |
| `departments.delete` | deactivate or delete a department | yes | yes | no | no | no |
| `departments.members.manage` | manage department members | yes | yes | yes | no | no |

### 2.4 Customers

| Key | Meaning | Owner | Admin | Manager | Agent | Customer |
|-----|---------|:-----:|:-----:|:-------:|:-----:|:--------:|
| `customers.view` | see customers | yes | yes | yes | yes | no |
| `customers.create` | create a customer | yes | yes | yes | yes | no |
| `customers.update` | edit a customer | yes | yes | yes | yes | no |
| `customers.deactivate` | deactivate a customer | yes | yes | no | no | no |
| `customers.export` | export customers | yes | yes | yes | no | no |
| `customers.note.create` | add an internal note | yes | yes | yes | yes | no |
| `customers.note.view` | see internal notes | yes | yes | yes | yes | no |

### 2.5 Tickets

| Key | Meaning | Owner | Admin | Manager | Agent | Customer |
|-----|---------|:-----:|:-----:|:-------:|:-----:|:--------:|
| `tickets.view` | see tickets (within scope) | yes | yes | yes | yes | no |
| `tickets.view.all` | see every ticket in the company with no scope | yes | yes | yes | no | no |
| `tickets.create` | create a ticket | yes | yes | yes | yes | no |
| `tickets.update` | edit ticket details | yes | yes | yes | yes | no |
| `tickets.assign` | assign to an agent | yes | yes | yes | no | no |
| `tickets.assign.self` | assign to yourself | yes | yes | yes | yes | no |
| `tickets.transfer` | move between departments | yes | yes | yes | no | no |
| `tickets.reply` | a public reply to the customer | yes | yes | yes | yes | no |
| `tickets.note.internal` | add an internal note | yes | yes | yes | yes | no |
| `tickets.attachment.upload` | attach a file | yes | yes | yes | yes | no |
| `tickets.resolve` | resolve the ticket | yes | yes | yes | yes | no |
| `tickets.close` | close the ticket | yes | yes | yes | no | no |
| `tickets.reopen` | reopen | yes | yes | yes | yes | no |
| `tickets.delete` | soft delete or archive | yes | no | no | no | no |
| `tickets.export` | export tickets | yes | yes | yes | no | no |
| `tickets.filters.save` | save shared filters | yes | yes | yes | yes | no |
| `tickets.bulk` | bulk actions | yes | yes | yes | no | no |

### 2.6 Conversations

| Key | Meaning | Owner | Admin | Manager | Agent | Customer |
|-----|---------|:-----:|:-----:|:-------:|:-----:|:--------:|
| `conversations.view` | see conversations (within scope) | yes | yes | yes | yes | no |
| `conversations.create` | start a conversation | yes | yes | yes | yes | no |
| `conversations.assign` | assign a conversation | yes | yes | yes | no | no |
| `conversations.close` | close or archive | yes | yes | yes | yes | no |

### 2.7 Knowledge base

| Key | Meaning | Owner | Admin | Manager | Agent | Customer |
|-----|---------|:-----:|:-----:|:-------:|:-----:|:--------:|
| `knowledge.view` | see published articles | yes | yes | yes | yes | yes |
| `knowledge.create` | create an article | yes | yes | yes | no | no |
| `knowledge.update` | edit an article | yes | yes | yes | no | no |
| `knowledge.publish` | publish or archive | yes | yes | yes | no | no |
| `knowledge.delete` | delete an article | yes | yes | no | no | no |
| `knowledge.feedback` | rate an article | yes | yes | yes | yes | yes |

### 2.8 SLA

| Key | Meaning | Owner | Admin | Manager | Agent | Customer |
|-----|---------|:-----:|:-----:|:-------:|:-----:|:--------:|
| `sla.view` | see policies and compliance state | yes | yes | yes | yes | no |
| `sla.manage` | create or edit policies, business hours and holidays | yes | yes | no | no | no |

### 2.9 Reports and analytics

| Key | Meaning | Owner | Admin | Manager | Agent | Customer |
|-----|---------|:-----:|:-----:|:-------:|:-----:|:--------:|
| `reports.view` | see the dashboard | yes | yes | yes | no | no |
| `reports.view.own` | see only their own metrics | yes | yes | yes | yes | no |
| `reports.export` | export CSV/XLSX/PDF | yes | yes | yes | no | no |

### 2.10 Billing and subscription

| Key | Meaning | Owner | Admin | Manager | Agent | Customer |
|-----|---------|:-----:|:-----:|:-------:|:-----:|:--------:|
| `billing.view` | see the subscription, usage and invoices | yes | yes | no | no | no |
| `billing.manage` | change the plan, cancel, renew | yes | no | no | no | no |

### 2.11 Settings, auditing and files

| Key | Meaning | Owner | Admin | Manager | Agent | Customer |
|-----|---------|:-----:|:-----:|:-------:|:-----:|:--------:|
| `settings.view` | see the company settings | yes | yes | yes | no | no |
| `settings.manage` | edit the company settings | yes | yes | no | no | no |
| `settings.security` | security policies (lockout, sessions) | yes | yes | no | no | no |
| `audit_logs.view` | see the audit log | yes | yes | no | no | no |
| `files.upload` | upload a file | yes | yes | yes | yes | yes |
| `files.delete` | delete a file | yes | yes | yes | no | no |

### 2.12 Customer portal (a completely separate scope)

| Key | Meaning | Note |
|-----|---------|------|
| `portal.tickets.create` | create a ticket | the customer for themselves only |
| `portal.tickets.view.own` | see their tickets | their own rows only, with internal notes blocked |
| `portal.tickets.reply` | reply on their tickets | |
| `portal.conversations.view.own` | their conversations | |
| `portal.knowledge.view` | published articles | |
| `portal.csat.submit` | rate a resolved ticket | once per ticket |
| `portal.profile.manage` | their details and password | |

### 2.13 Platform (Super Admin)

| Key | Meaning |
|-----|---------|
| `platform.organizations.view` | see every company |
| `platform.organizations.manage` | activate, suspend, reactivate |
| `platform.plans.manage` | manage plans, limits and features |
| `platform.settings.manage` | platform settings and maintenance |
| `platform.audit.view` | platform audit |
| `platform.metrics.view` | platform metrics |

**Rule:** `platform.*` permissions are completely forbidden to any role inside a company, and company
permissions are forbidden to the Super Admin (ADM-07).

**Permission state against the code (11 December 2026):** the test
`test/permission-catalogue.e2e-spec.ts` prevents any route from asking for a key that is not in the
catalogue (confirmed: zero). But some keys in the catalogue are still **not tied to a guard on any
route**, and this is their state in detail:

- **Covered inside the service (5):** `tickets.reply` and `tickets.note.internal` (in
  `tickets.service.ts`), and `tickets.resolve`, `tickets.close` and `tickets.reopen` (in
  `ticket-state.machine.ts`).
- **`tickets.assign.self` now works (11 December 2026):** the route used to ask for `tickets.assign`
  only, so whoever held the narrow permission could not use it at all. It is now
  `@RequireAnyPermissions('tickets.assign', 'tickets.assign.self')`, and the service refuses assigning
  to someone else for a holder of the narrow permission (`test/ticket-assign-self.e2e-spec.ts`).
- **Features not built yet (12):** `settings.view`, `settings.manage`, `settings.security`,
  `tickets.export`, `tickets.bulk`, `tickets.filters.save`, `tickets.delete`, `customers.export`,
  `reports.view.own`, `files.upload`, `files.delete`, `users.activity.view` — their screens and routes
  do not exist, so the key in the catalogue represents intent rather than a working function.
- **Ticket scope — implemented (11 December 2026):** the gap that used to be here is closed. The new
  `membership_departments` table (membership to department, more than one department per member,
  `unique(membership_id, department_id)`, indexes on both columns, cascade deletion when the
  membership or the department goes) is what decides the departments. The condition lives in
  `apps/api/src/modules/tickets/ticket-scope.ts` and is applied to lists, search, filters, detail by
  id, reports, dashboard counters, CSV export and notifications: a member sees what is assigned to
  them plus unassigned tickets in their own departments, a manager the departments they manage, the
  super admin is untouched, and `tickets.view.all` opens neither another company nor another
  department. Proof: `test/ticket-scope.e2e-spec.ts` (11 cases: IDOR, parameter tampering, department
  isolation, assigned and unassigned, moving a member between departments and showing the effect
  immediately, export, reports and counters under the same rules).

**Implementation note (11 December 2026):** the catalogue lives in `packages/shared/src/permissions.ts`,
and no role grants `platform.*` — nor will one, because every role lives inside a company. A platform
session (`scope: 'platform'`) takes the six directly from `users.is_platform_admin` (the flag is read
on every request, so withdrawing it removes access immediately), and every route still declares its
key in `@RequirePermissions`. The detail is in docs/07 §3.10.

---

## 3. Data scope

The permission says "you may see"; the scope says "what you see". This is the most important detail in
the whole system after isolation itself.

| Role | Ticket scope | Conversation scope | Customer scope | Report scope |
|------|--------------|--------------------|----------------|--------------|
| Owner | the whole company | the whole company | the whole company | the whole company |
| Admin | the whole company | the whole company | the whole company | the whole company |
| Manager | their departments plus what is assigned to them | their departments | the whole company (read) | their departments |
| Agent | what is assigned to them plus unassigned tickets in their department | what is assigned to them | customers who have tickets with them | their own metrics |
| Customer | their own tickets | their own conversations | their own profile | nothing |

**Implemented (11 December 2026):** `apps/api/src/modules/tickets/ticket-scope.ts` builds the Prisma
condition from `permissions` plus `departmentIds` plus `managedDepartmentIds`, which are computed on
every request in `AccessContextService` from the `membership_departments` table plus department
managers. Applied to: the ticket list, search and filters, tickets by id (outside the scope means 404),
ticket messages and attachments, the ticket report and the SLA report, dashboard counters, and CSV
export. A portal customer session is excluded because it is already confined to one customer. The
system `manager` role no longer holds `tickets.view.all`, so the scope actually applies.

**The implementation (the original design):** the scope becomes a condition in the repository, not a
filter after fetching:

```ts
// design: tickets/tickets.scope.ts
function ticketScope(ctx: TenantContext): Prisma.TicketWhereInput {
  const base = { organizationId: ctx.organizationId, deletedAt: null };
  if (ctx.can('tickets.view.all')) return base;
  if (ctx.role === 'manager')
    return { ...base, OR: [
      { departmentId: { in: ctx.managedDepartmentIds } },
      { assignedMembershipId: ctx.membershipId },
    ]};
  return { ...base, OR: [
    { assignedMembershipId: ctx.membershipId },
    { assignedMembershipId: null, departmentId: { in: ctx.departmentIds } },
  ]};
}
```

**Why filter in the query rather than after it?** Because filtering after fetching leaks the result
count (`total`) and makes pagination wrong, and any `include` can drag in rows that are not allowed.

---

## 4. Custom roles

| Item | Decision |
|------|----------|
| Creation | an Owner or Admin holding `roles.create` |
| Content | a name, a description and a set of permissions from the catalogue |
| Constraints | a role may not grant a permission its creator does not hold (privilege escalation prevention) |
| System roles | `is_system=true` — never deleted, and their permissions never edited |
| Deletion | allowed only when no membership is tied to the role; otherwise it is deactivated |
| Maximum | per plan (for example Pro: 10 roles) |
| Display | all roles in one screen, with a "system" marker |
| Change | any edit increments the company's `permissions_version`, so the whole cache is invalidated immediately |

**A custom role is not a copy of a system role:** it is an independent set of permissions. If a company
wants "a department manager with fewer permissions", it creates a new role rather than editing Manager.

---

## 5. Permission calculation and caching

```mermaid
sequenceDiagram
    participant C as Client
    participant G as PermissionGuard
    participant K as Redis (perm cache)
    participant DB as PostgreSQL
    C->>G: request plus token (carrying ver)
    G->>K: perm:{org}:{user}:{ver}
    alt present
        K-->>G: the set of keys plus the scope
    else absent
        G->>DB: role → role_permissions → permissions
        DB-->>G: the keys
        G->>K: store for 15 minutes
    end
    G->>G: is the required key present?
    G-->>C: 200 or 403
```

- **The cache key carries `ver`**, the company's permission version. Any role or permission change
  increments `organizations.permissions_version`, so old keys are never read again even if their TTL
  has not expired.
- **`ver` is also in the token**, so the request verifies that the token is not stale with respect to
  permissions.
- **The JWT does not carry the permission list**, because the list can change and the token lives for
  15 minutes.

---

## 6. Enforcement points

| Point | What it prevents |
|-------|------------------|
| `PermissionGuard` on the route | calling an operation that is not allowed |
| `ticketScope()` / `customerScope()` in the repository | seeing rows outside the scope |
| An ownership check in the service | editing an entity that is not yours inside the same scope |
| `TenantGuard` | any access to another company |
| The socket's `handleConnection` | live events without a permission |
| Field filtering in the DTO (serializer) | leaking fields (such as internal notes to a customer) |
| The frontend (hiding) | a bad experience only — **not protection** |

**Internal notes specifically:** they are not only a route permission; they are mandatory filtering in
every query that can reach a customer. Test `ISO-24` and the dedicated test `TKT-31` prove it.

---

## 7. Permission test matrix

| # | Test | Expected |
|---|------|----------|
| PERM-01 | an Agent calls `POST /roles` | 403 |
| PERM-02 | an Agent calls `GET /users` | 403 |
| PERM-03 | a Manager edits the company settings | 403 |
| PERM-04 | an Admin deletes a ticket | 403 (the owner only) |
| PERM-05 | an Admin tries to edit a system role | 403 |
| PERM-06 | an Owner deletes the last active Owner | 400/409 with a clear reason |
| PERM-07 | an Agent views a ticket assigned to someone else in another department | 404 |
| PERM-08 | an Agent views an unassigned ticket in their department | 200 (under the proposed scope) |
| PERM-09 | a Customer calls any company route | 403 |
| PERM-10 | a user with a custom role missing a permission attempts the operation | 403 |
| PERM-11 | editing a role's permission takes effect immediately without signing in again | 403 on the next request |
| PERM-12 | a Super Admin calls a company route | 403 |
| PERM-13 | a company user calls a platform route | 403 |
| PERM-14 | an Agent exports a report | 403 |
| PERM-15 | a Manager views another department's report | zero data, their department only |

---

## 8. Proof of tenant isolation (summary)

Isolation is not done with "careful code"; it is done with four layers plus 25 tests (the `ISO` matrix
in `04-security.md`). The summary that travels into any review:

1. **The company is part of every query key** — enforced automatically, not by hand.
2. **The relations themselves are confined to the company** —
   `FOREIGN KEY (customer_id, organization_id)` prevents tying a row to another company's row at the
   database level.
3. **The database refuses** — RLS on the sensitive tables.
4. **The tests fail if isolation breaks** — 25 attempts in CI.

---

## 9. Open permission decisions

| # | Point | Proposal | Needs approval? |
|---|-------|----------|-----------------|
| PRM-01 | Agent scope: "assigned plus unassigned in their department" or "assigned only"? | both (so they can pick up tickets) | yes |
| PRM-02 | does a Manager see every company customer or only their department's? | the whole company for reading, edits only on their department's customers | yes |
| PRM-03 | can an Owner withhold a specific permission from an Admin? | yes, by editing a custom copy of the Admin role | yes |
| PRM-04 | `tickets.delete` for the owner only? | yes | no |
| PRM-05 | one role per membership or more? | one for now | yes (same as DBQ-03) |

---

## Change log

| Date | Correction | Why |
|------|------------|-----|
| 11 December 2026 | the member-to-department table is `membership_departments`, not `member_departments` | the name in the schema; a reader looking for the table has to find it |
| 11 December 2026 | the document was translated into English | the repository reads in English only; the product interface stays Arabic-first |
