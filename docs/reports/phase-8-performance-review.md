# Phase 8 — performance review (static pass)

**Reviewed at:** commit 8987dd3, `apps/api/src` and `prisma/schema.prisma`.
**Method:** reading the query patterns. No profiling, no `EXPLAIN` plans and no load test: this
environment cannot run the API or a database, so this document contains no timings and makes no
claim about how fast anything is. It records the shapes that decide how a query behaves as a tenant
grows, which is the part that can be read.

## What is already right

- **The schema is indexed deliberately.** 55 models carry 85 composite `@@index` declarations and 24
  `@@unique` constraints, and the tenant column leads the composite indexes, which is what a query
  filtered by organization needs first.
- **Lists are paginated.** The audit log takes `limit`/`offset` and returns a total from a second
  query inside the same `Promise.all` (`audit.service.ts:94-104`); conversations page with a cursor
  and fetch `limit + 1` to know whether another page exists (`conversations.service.ts:334`);
  tickets and customers take a limit.
- **Counts are done in the database.** The dashboard's ticket counters and status breakdown are
  `count` and `groupBy` calls, not rows pulled into memory and counted in JavaScript.

## Findings

### 1. The dashboard's average first response is a sample, not an average

`dashboard.service.ts:51-57` fetches the 500 most recent SLA rows that have a first response
(`orderBy: { firstResponseAt: 'desc' }, take: 500`) and averages them in JavaScript. Past 500
responded tickets, the number on the dashboard is the average of the newest 500, while the card is
labelled as the average. For a busy tenant the figure drifts toward recent behaviour without saying
so, and the cost of the query does not fall as the table grows only because the sample is capped.

**Fixed in this phase (5850bab, unverified until CI runs).** The mean of a difference is the
difference of the means over the same rows, and an SLA row belongs to exactly one ticket, so the
figure is now two aggregates: the average `first_response_at` over the tracked rows, and the average
`created_at` over exactly the tickets that have a first response. Exact, and no sample.

### 2. The customer CSV export stops at 5,000 rows without saying so

`customers.service.ts:73-77` exports with `take: 5000` and returns the file with no indication of a
cap: a company with 6,000 customers gets a file of 5,000 and no way to know. This is a correctness
problem in the deliverable rather than a performance one, and it is the kind of silent truncation
that erodes trust in an export. Either stream the rows without a cap, or refuse above the cap with a
clear message, or say so in the file and the UI.

### 3. Nothing stops a future unbounded query

80 `findMany` calls exist; 79 of them have no `take`. Most are bounded by their subject (a role's
permissions, a membership's departments, a user's sessions, a plan catalogue) and are fine. The
pattern has no guard, though: a list over a growing table added later with no `take` would look
exactly like the safe ones. A review checklist line, or a lint rule that requires `take` on
`findMany` calls outside a small allowlist, is cheap insurance.

## Owed by this phase

- Load test against a seeded database with a realistic tenant size (tickets in the hundreds of
  thousands), measuring the dashboard, ticket list, reports and export.
- `EXPLAIN (ANALYZE, BUFFERS)` on the six heaviest queries, and an index review based on what it
  shows.
- Front-end bundle budget: the web app ships Recharts, i18next, TanStack Query and Socket.IO; no
  measurement of the built bundle exists yet.
