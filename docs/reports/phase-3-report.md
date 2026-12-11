# Phase 3 report: the support foundation

**Date:** 9 December 2026
**Repository:** `https://github.com/omarahmed7x/nexadesk` — last commit `6aac939`
**Related:** `docs/03-database.md` §4.4 and §4.5, `docs/06-business-rules.md` §1, `docs/05-permissions.md`, `docs/12-rls-coverage.md`

---

## 1. Overview

Phase 3 builds the support foundation: customers, departments, tickets, ticket messages, internal notes,
attachments and the activity log. Everything here runs on the server and is covered by tests, and the
screens show real data created through the API itself, not demo data.

The decisions adopted in phase 2 still hold: accepting an invitation means confirming the email, and
confirming the email does not change the account's state. They are applied on all the new routes.

---

## 2. The functionality that was built

### 2.1 Customers

- Create, view, search (by name / email / company / phone), filter by state, edit, deactivate.
- A duplicate email inside the same organization is refused with `400 CUSTOMER_EXISTS`, and the constraint
  is enforced by a partial index in the database too (`customers_org_email_live_key`), not in the code
  alone.
- Deletion is soft (`deleted_at`) so tickets and messages keep a reference to a real row.
- Internal notes per customer, shown with their author and time, ordered: pinned first, then newest.
- `customers.deactivate` is a separate permission: a support agent can create and edit, but deactivation
  is refused with `PERMISSION_DENIED`.

### 2.2 Departments

- Create, view, archive. A duplicate name is refused with `400 DEPARTMENT_EXISTS` (the partial index
  `departments_org_name_live_key`).
- Archiving is not deletion: tickets that pointed at the department keep their reference.
- A support agent can see departments but cannot create them (403), and that is covered by a test.

### 2.3 Tickets

- The ticket number is generated from a counter row per organization locked inside the same transaction
  that creates the ticket (`SELECT … FOR UPDATE`). The tests prove that two tickets in a row take two
  consecutive numbers. The first attempt used `INSERT … ON CONFLICT DO UPDATE` and it produced a 500 on a
  duplicate number, so I replaced it with the explicit lock the document describes.
- The lifecycle lives in one place: `apps/api/src/modules/tickets/domain/ticket-state.machine.ts`. Any
  transition not in the table is refused with `409 TICKET_INVALID_TRANSITION`. Resolving needs a public
  reply, pending needs a reason, and closing does not go straight back to `in_progress`.
- `version` for optimistic locking: two concurrent edits on the same ticket, and the second gets
  `409 TICKET_CONFLICT` instead of writing over the first.
- `last_activity_at` is separate from `updated_at` and is updated with messages and attachments, and it is
  what the list is sorted by.
- The team's first public reply stops the first response clock (`first_response_at`). An internal note does
  not count towards it.

### 2.4 Messages and internal notes

- A public message or an internal note on the same table behind an `is_internal` flag.
- Filtering on the server: any reader without `tickets.note.internal` never receives internal notes at
  all, rather than the screen hiding them.
- Adding an internal note without the permission is refused with 403, and replying on a closed ticket is
  refused with 409.

### 2.5 Attachments

- The file is saved on disk under a folder per organization, with a random name rather than the original
  file name, and the database stores the metadata and the `sha256`.
- A download checks the organization first, then that the file belongs to this ticket, and only then reads
  the bytes. Another organization gets a 404, not a file.
- The upload, the metadata row and the activity line run in one transaction.
- The current driver is local (`STORAGE_DIR`). An object storage driver replaces it without any ticket code
  changing, because the interface is three functions only.

### 2.6 The activity log

- `ticket_activities` is append-only: creation, state change (from / to), assignment and unassignment, file
  attached.
- It is shown on the ticket screen with the name and the time.

### 2.7 Real data for review

`seed.ts` stayed as it was (the permission catalogue and the role templates only) so it stays safe for
production. And I added a separate command:

```bash
DEMO_PASSWORD='…' pnpm --filter @nexadesk/api prisma:seed:demo
```

It creates one organization holding customers in Arabic and English, 3 departments, 3 categories, and 4
tickets in four states with messages and an internal note. It refuses to run without `DEMO_PASSWORD`, and
does nothing if the organization already exists.

---

## 3. Isolation and RLS

- `tickets` and `ticket_messages` (two of the seven approved in D-03) were born with their policies in the
  same migration, so there is no moment where a table exists without protection.
- `ticket_activities`, `ticket_categories`, `ticket_counters` and `ticket_attachments` also took the same
  policy in the same migration that creates them.
- Every tenant query goes through the scoped client, which takes the organization from the request context
  rather than the payload, and `set_config(..., true)` inside the transaction only.
- Access to another organization returns 404 rather than 403 on every ticket, customer, department and
  attachment route, so the id itself does not leak.
- `docs/12-rls-coverage.md` was updated: every table, its policy and the test proving it.

**A hole closed during testing:** a ticket used to accept a `department_id` from another organization,
because the foreign key proves the department exists in the world, not that it is yours. The service now
confirms the department belongs to the organization and returns 404. The test failed before the fix and
passed after it.

---

## 4. The tests and the actual results

| Suite | Result |
|-------|--------|
| API — unit (4 files) | 14/14 pass (6 of them for the state machine) |
| API — e2e (7 files) | 60/60 pass |
| Web — unit (3 files) | 9/9 pass |
| Typecheck (api + web) | clean |
| Web build | succeeded |

Coverage of the new phase in e2e:
- customers: create / search / duplicate email refused, agent permissions, 404 across organizations, notes
  and their author, soft delete with the row remaining.
- departments: create / duplicate refused / archive, 404 across organizations, the agent blocked from
  creating.
- tickets: consecutive numbers, resolving refused without a public reply and accepted after it,
  `closed → in_progress` blocked, version conflict, assignment, 404 across organizations, attachments
  (upload / list / download with the same bytes / activity log), and a department from another
  organization refused.

**An operational note:** the security tests (rate limiting) have to run sequentially. I ran them once in
parallel with the rest of the files and the security file failed, and when I ran it alone it passed 18/18.
The tests are not independent of each other because of the counters they share on Redis, and that is a
constraint of how they are run, not of the code.

---

## 5. A new database from zero

I created a new database `nexadesk_fresh` from zero:

- `prisma migrate deploy` applied every migration (including the phase 3 migrations) successfully.
- `prisma:seed` created the permission catalogue and the five role templates.
- `prisma:seed:demo` created the demo organization with all its data.

So there is no hidden manual step: migrations plus seed equals a working database.

---

## 6. The screens

These screens were captured against the running application, and the data in them is real rows created
through the API:

| # | Screen | State |
|---|--------|-------|
| 22 | customers — Arabic / light | list + search + state filter + add |
| 23 | customers — notes open | internal notes with their author and time |
| 24 | customers — English / dark | the same screen in the opposite direction |
| 25 | departments — Arabic / light | list + add |
| 26 | departments — English / dark | the same screen |
| 27–28 | customers and departments — mobile | a card list instead of a scrolling table |
| 29 | tickets — Arabic / light | 5 tickets in 5 states, different priorities |
| 30 | tickets — English / dark | the same list |
| 31 | a ticket — Arabic / light | the available transitions + the conversation + an internal note |
| 32 | a ticket — English / dark | a ticket waiting on the customer with the reason for waiting |
| 33–34 | tickets and the ticket detail — mobile | the same content at 390 pixels |
| 35–36 | attachments and the activity log | a real uploaded file, and one activity line per event |

The state buttons on the ticket screen come from the same transition table, filtered by the user's
permissions, so no button appears for a state that is not allowed from the current state. The transition
conditions (a public reply before resolving, a reason before pending) are still enforced on the server, and
the screen shows the refusal reason in text if the user tries.

---

## 7. The repository

The phase 3 commits on `main`:

```
ea8ae22  feat(db): tickets, ticket messages, activities and categories
8c96e5f  feat(api): ticket lifecycle as one table the API and the UI both read
e191c14  feat(api): tickets with a locked counter, messages and lifecycle endpoints
3082576  test(api): nine end-to-end tests for the ticket lifecycle
345ce5a  feat(web): tickets list and ticket screen
9e96823  feat(api,web): ticket attachments and the activity feed
ac7f8ed  feat(seed): a demo organization behind its own command
b9117b1  docs(rls): record the ticket tables and the tests that prove each policy
6aac939  docs(readme): Phase 3 status, the demo seed command and the enforced ticket rules
```

---

## 8. What was deliberately not done, and known issues

1. **Ticket tags (`ticket_tags` and `ticket_tag_links`) do not exist yet.** The document mentions them in
   §4.5 as part of the support tables. I built all the other tables, and the tags stopped me because they
   are useless without filtering and search in the list, and they would have been two tables used by no
   screen. I need your decision: build them now with the list filter, or defer them to the phase that has
   the saved filters?
2. **No SLA engine.** The columns (`due_at`, `first_response_at`, `resolved_at`) exist and are written
   correctly, but computing the deadlines and the escalation is phase 7 according to the roadmap.
3. **`docker compose up` has never run here.** There is no Docker daemon in the environment I work in, so
   every test and screenshot comes from a direct run against local Postgres and Redis. That is an
   environment constraint, not a defect in the project.
4. **Email is still the `log` driver.** Sending real messages is phase 5.
5. **Attachments are on local disk.** Fine for review and for a single-server run; before a multi-server
   deployment an object storage driver is needed, and the interface is ready for it.
6. **A failed upload leaves the file on disk.** The file is written before the row in the database, and if
   the transaction fails it is not removed. That is a slow leak needing a cleanup job, and it is recorded
   here rather than described as not existing.

---

## 9. What comes next

Phase 4 (conversations) will not start before you review this report, as with every phase. If you approve,
the next step is `conversations` and `conversation_messages` with RLS policies in the same migration, and
linking them to tickets.
