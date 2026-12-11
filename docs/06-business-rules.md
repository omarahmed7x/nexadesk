# 06 — Business rules

**Source:** PART 12 (tickets), PART 14 (SLA), PART 16 (notifications), PART 18 (customer satisfaction),
PART 19 (auditing), PART 20 (subscriptions), PART 10/11/15/23/24.
**Related:** the tables in `03-database.md`, the permissions in `05-permissions.md`, the routes in
`07-api.md`.

The rules here are written so they convert straight into code: every rule has a condition, a result, a
side effect, and one place where it is implemented.

---

## 1. The ticket lifecycle

### 1.1 States

| State | Meaning | Stops the SLA clock? | Visible to the customer? |
|-------|---------|----------------------|--------------------------|
| `open` | new, work has not started | no | yes |
| `in_progress` | an agent is working on it | no | yes |
| `pending` | waiting on the customer or a third party | yes (when the policy says so) | yes |
| `resolved` | resolved, waiting for confirmation or closing | yes (resolution reached) | yes |
| `closed` | finished for good | yes | yes |
| `reopened` | was resolved and came back | no (a new cycle) | yes |

### 1.2 The transition matrix

Any transition not in this table is a 409 with the code `TICKET_INVALID_TRANSITION`. The table is the
only source (`ticket-state.machine.ts`), and the interface reads it to decide which buttons to show.

| From | To | Who | Conditions | Side effect |
|------|----|-----|------------|-------------|
| — | `open` | anyone with `tickets.create`, or the customer | valid data plus plan limits | create the SLA row and the number, notify "new ticket" |
| `open` | `in_progress` | `tickets.update` | an agent is assigned | does it start the first response? No — the clock runs from creation |
| `open` | `pending` | `tickets.update` | a reason is required | pause the clock, notify the customer |
| `open` | `resolved` | `tickets.resolve` | at least one public reply exists | record `resolved_at`, close the SLA, request a rating |
| `open` | `closed` | `tickets.close` | — | a direct close is allowed (duplicate or invalid ticket) |
| `in_progress` | `pending` | `tickets.update` | a reason is required | pause the clock |
| `in_progress` | `resolved` | `tickets.resolve` | a public reply exists | as above |
| `in_progress` | `open` | `tickets.update` | the assignment is removed | — |
| `pending` | `in_progress` | `tickets.update` or a customer reply | — | resume the clock |
| `pending` | `resolved` | `tickets.resolve` | — | close the SLA |
| `pending` | `closed` | `tickets.close` | — | — |
| `resolved` | `closed` | `tickets.close` or the automatic close | the grace period has passed | — |
| `resolved` | `reopened` | `tickets.reopen` | inside the grace period (or beyond it with a permission) | `reopen_count++` and a new resolution cycle |
| `closed` | `reopened` | `tickets.reopen` | inside the grace period | the same |
| `reopened` | `in_progress` | `tickets.update` | — | — |
| `reopened` | `resolved` | `tickets.resolve` | a public reply exists | — |

**Additional rules:**
- `closed` never goes back to `in_progress` directly: it must go through `reopened`. That prevents a
  closed record being edited by mistake.
- `resolved` becomes `closed` automatically after **72 hours** (a value each company can configure)
  through a job, recorded in the activity as `auto_closed`.
- A customer may reopen a resolved or closed ticket within **14 days**; after that a new ticket has to
  be opened and linked to the original (`related_ticket_id` in the notes).
- `reopen_count` increments every time, and above three the ticket is tagged `recurring_issue`
  automatically.

### 1.3 The definition of "first response"

The first **public message** from a member of the company team on the ticket:
- internal messages (`is_internal=true`) **do not count**;
- system messages **do not count**;
- a customer reply **does not count** (it is what the ticket is waiting for);
- the first response stops the first-response clock and leaves the resolution clock running, which
  started at creation.

### 1.4 The ticket number

```
ticket_number = "{organization_settings.ticket_number_prefix}-{sequence}"
example: ACME-1042
```
- The sequence is per company, generated inside the transaction with a lock on the company counter row
  (`SELECT ... FOR UPDATE`), not with `MAX() + 1`.
- The prefix is editable in the company settings, and changing it does not affect older numbers.
- The number is for display and human support; the internal link is the UUID.

### 1.5 Assignment rules

- Assigning someone who is not an active member of the same company is forbidden (TKT-30): a check in
  the service plus a composite constraint in the database.
- Assignment does not stop the SLA clock, unless the ticket was `pending`, in which case it returns to
  `in_progress`.
- `Assign to me` needs `tickets.assign.self`; assigning someone else needs `tickets.assign`.
- Reassignment is recorded in the activity with the from and to values.
- An agent on leave (not a state in the requirements): when the membership is `suspended`, the tickets
  assigned to them appear to the department manager in a "needs assignment" list.

---

## 2. SLA calculation

### 2.1 Inputs

| Input | Source |
|-------|--------|
| Creation time | `tickets.created_at` |
| Priority | `tickets.priority` |
| Policy | `sla_policies` (first response, resolution, whether `pending` pauses) |
| Working calendar | `business_hours.weekly_schedule` plus `timezone` |
| Holidays | `holidays` |
| Pausing | `sla_tracking.paused_at` plus `total_paused_seconds` |
| First response | `tickets.first_response_at` |
| Resolution | `tickets.resolved_at` |

### 2.2 The algorithm

The principle: **walk the working calendar minute by minute logically, rather than subtracting two
dates.** The function is pure: it takes everything as input and returns a result with no database read,
so it can be tested on its own.

```
function computeDueAt(startAt, minutes, calendar, holidays, timezone):
    t = nextWorkingInstant(startAt, calendar, holidays, timezone)
    remaining = minutes
    while remaining > 0:
        segmentEnd = endOfCurrentWorkingSegment(t, calendar, holidays, timezone)
        available  = minutesBetween(t, segmentEnd)
        if available >= remaining:
            return t + remaining minutes
        remaining -= available
        t = nextWorkingInstant(segmentEnd, calendar, holidays, timezone)
    return t

function computeState(tracking, now):
    if tracking.first_response_at is null and now > first_response_due_at -> breach(first_response)
    if tracking.resolved_at is null     and now > resolution_due_at     -> breach(resolution)
    if now > resolution_due_at - 25% of window -> at_risk
    else -> on_track
```

**Pausing:** on `pending` we record `paused_at`; on resume we compute `paused_seconds` and add it to
both `first_response_due_at` and `resolution_due_at`. The computed columns (`due_at`) are what the lists
and reports read, and the full calculation runs on every change that matters (creation, priority
change, policy change, pause, resume).

**Why `nextWorkingInstant` before starting?** Because a ticket opened on Friday at 22:00 has to start at
the first working minute, not consume time in which no work happens.

### 2.3 A worked example

Policy: High — 60 minutes to first response, 8 hours to resolution. Calendar: Sunday to Thursday
09:00–17:00, Friday and Saturday closed, `Africa/Cairo`, no holidays.

| Event | Time | Time consumed | Time remaining |
|-------|------|---------------|----------------|
| Ticket created | Thursday 16:30 | 30 minutes (16:30–17:00) | 30 minutes |
| Friday and Saturday | closed | 0 | 30 minutes |
| Sunday 09:00 | work starts | 30 minutes | 0 |
| **First response due** | **Sunday 09:30** | | |

If the ticket moved to `pending` on Sunday at 09:10 and back to `in_progress` at 11:40, then 10 minutes
were consumed with 20 remaining, so the due time becomes Sunday 12:00.

### 2.4 Edge cases that must be tested

| # | Case | Expected result |
|---|------|-----------------|
| SLA-T01 | created outside working hours | the clock starts at the first working hour |
| SLA-T02 | created on a holiday | it starts at the first working day after it |
| SLA-T03 | created 5 minutes before the end of the day with a 60-minute target | 5 minutes today plus 55 the next day |
| SLA-T04 | repeated pausing and resuming | the total paused time is added to the due time |
| SLA-T05 | paused while the policy has `pause_on_pending=false` | the clock keeps running |
| SLA-T06 | priority changed from Low to Critical | recalculated from the creation time under the new policy |
| SLA-T07 | priority changed from Critical to Low | recalculated, and a breach recorded before the change stays recorded |
| SLA-T08 | resolved before the due time | `met` with no breach |
| SLA-T09 | reopened after resolution | a new resolution cycle, and the first cycle's breach stays recorded |
| SLA-T10 | working hours changed while a ticket is open | the open tickets are recalculated on the new calendar |
| SLA-T11 | daylight saving time in `Africa/Cairo` | computed in the zone, not with a fixed offset |
| SLA-T12 | the resolution target is longer than the hours left today | it extends into the next day |
| SLA-T13 | a direct close with no resolution | no resolution breach (the ticket was closed administratively) |
| SLA-T14 | a ticket with no policy (a priority with no active policy) | it does not follow an SLA, and is marked "no policy" |

### 2.4.1 Implementation state (§2 — SLA-T06/T07, BRL-03)

**Implemented (11 December 2026):** changing the priority is a real route
(`PATCH /tickets/:id/priority`, permission `tickets.update`, with `version`), and it recalculates both
due times from the ticket's creation time under the policy that now matches the new priority
(`SlaService.replanForPriority`). A breach recorded before the change stays where it is, and the
accumulated paused time is added to both new due times the same way a resume does. If the new priority
has no policy and there is no default policy, the tracking row is removed only when no breaches are
recorded; otherwise it stays as it is and a warning is logged. Coverage:
`test/ticket-priority.e2e-spec.ts` (six cases).

### 2.5 Breach detection

- `sla-scan` runs every minute, reads `sla_tracking` by `next_check_at <= now()`, updates `state`, and
  inserts into `sla_breaches` once per type (`unique(ticket_id, breach_type)`).
- The "approaching breach" notice goes out at 75% of the window (`at_risk`), once per type.
- A recorded breach **is never removed** if the priority changes later. It is history, not current
  state.
- `minutes_over` is computed from `due_at` to the actual resolution or response time, or to now if it
  has not happened.

### 2.6 Who writes the breach row

`sla_breaches` is the only source for any breach number in the reports, so every path that detects a
breach must write its row:

| Path | Writes `detected_by` | When |
|------|----------------------|------|
| the periodic sweep | `sweep` | a ticket **still open** passed its due time |
| a late first response | `reply` | the reply was recorded after the first-response due time |
| a late resolution | `resolution` | the ticket was closed **after** the resolution due time |

The important edge case: resolving after the resolution due time used to be recorded as `met` with no
breach row, and the sweep never sees resolved tickets, so the breach disappeared from the log and the
report looked clean. Now `evaluateSla` returns `breached`/`resolution` when
`resolved_at > resolution_due_at`, `syncResolution` writes the row at that moment
(`detected_by='resolution'`), and the unique key on `(ticket_id, breach_type)` prevents duplicates.

### 2.7 Sweep scheduling

The sweep that writes breaches runs inside the API process, but it behaves like a job rather than a
timer:

- **One lock across replicas:** each pass takes a Redis lock with `SET NX PX` and a token, and releases
  it with compare-and-delete (Lua) so a pass that outlived the lock duration does not release a lock
  another replica took after it. A replica that does not get the lock skips the cycle and says so in
  the result (`reason: 'locked'`).
- **A time ceiling per pass:** `SLA_SWEEP_MAX_PASS_MS` (20000 by default, minimum 1000, maximum
  300000). The pass stops starting new organizations once the ceiling is reached, and the lock lasts 15
  seconds longer than the ceiling.
- **Resume rather than restart:** the last organization finished is stored as a cursor in Redis, and the
  next pass starts after it and wraps around, so repeated ceilings still cover every organization.
- **A record of the last run:** start and end time, duration, organization count, breach count, whether
  the pass was truncated, and the error if it failed. `GET /sla/sweep/status` returns that record plus
  whether a lock is held right now, the resume point, `intervalSeconds` and `maxPassMs`.
- **If Redis is down:** the sweep continues without a lock with a warning in the log (`degraded`),
  because missing a breach is worse than two passes over the same tickets, and the sweep is idempotent.
  The status reports `redisReachable: false` in that case.
- **Tests:** ten unit cases (lock, ceiling, cursor, failure, record) and four e2e cases (two simultaneous
  cycles mean only one runs, the record with its numbers, the status without a session returns 401).

### 2.8 The default policy for a new organization

A newly registered organization must have a working SLA policy from the first moment, otherwise tickets
are created with no due time at all: no `sla_tracking`, no breaches, and no numbers in the reports.
Therefore:

- `POST /auth/register` creates a `Default` policy inside the same transaction that creates the
  organization (if the transaction fails, there is neither an organization nor a policy). The values:
  240 minutes to first response, 1440 minutes to resolution, `pause_on_pending=true`, `is_default=true`,
  `is_active=true`.
- Those minutes are minutes of **working time** computed on the organization's default `business_hours`
  calendar, not wall-clock minutes (see 2.2).
- Migration `20261211020000_default_sla_policy_backfill` covers organizations created before the change,
  and is safe to run again.
- The test `apps/api/test/default-sla-policy.e2e-spec.ts` walks the real registration path (register,
  verify email, sign in, customer, ticket) and confirms the policy exists and that the ticket received
  real `first_response_due_at` and `resolution_due_at` values.

---

## 3. Subscriptions and limits

### 3.1 Plan limits

| Limit | How it is counted | Where it is checked |
|-------|-------------------|---------------------|
| Max users | active memberships | on invite and on acceptance |
| Max customers | customers not deleted | on creating a customer |
| Max tickets | tickets created in the calendar month | on creating a ticket |
| Storage | the sum of `size_bytes` of available files | before the upload starts (declared size) and after it |
| Custom roles | the number of custom roles | on creating a role |

**The implementation rule:** the check runs inside the transaction that performs the create, and after
it. A check only before is not enough (a race between two requests). A Redis counter is for early
warning only, and the source of truth is always a `COUNT` from the database.

### 3.1.1 Implementation state (what actually runs)

The check is implemented in `apps/api/src/modules/billing/entitlements.service.ts`, called from every
create route:

| Limit | How the code counts it | The route that checks it |
|-------|------------------------|--------------------------|
| Max users | active memberships plus `pending` invitations that have not expired | `POST /invitations` |
| Max customers | customers not deleted (`deleted_at IS NULL`) | `POST /customers` |
| Max tickets | tickets of the current calendar month (UTC) | `POST /tickets` |
| Storage | the sum of `size_bytes` of every file in the organization | uploading an attachment on a ticket or a conversation |

Deliberate decisions, each with a comment in the code:
- **An organization with no active subscription is not gated:** there are no gates until there is a
  subscription (`trial`/`active`/`past_due`). The gate applies to a subscribing customer only, and the
  message says the plan is what is missing, not that something is broken.
- **Invitations reserve a seat:** a pending invitation counts as a user, so a three-user plan cannot
  send ten invitations that all arrive later.
- **Storage is compared in whole megabytes (rounded up):** a 1024 MB plan refuses an upload that starts
  the 1025th megabyte.
- **The check happens before the write, not after:** the counter and the create are on the same path, so
  the refusal happens before any row or any file on disk. A race between two simultaneous requests can
  allow one extra in the edge case, and the refusal shows on the following request; a full lock needs an
  atomic counter in the database and is deferred as a decision.
- **The 80% and 95% notices (§3.2) are built:** the badge and the banner read `usageState`, and the
  in-app notice is written into `notifications` from the same calculation (detail in §3.2).

### 3.1.2 The invoice PDF

`GET /billing/invoices/:id/pdf` returns the invoice as a PDF, generated on the server rather than printed
from the browser (C-09):

- **The Arabic font is embedded in the file:** `apps/api/assets/fonts/IBMPlexSansArabic-*.ttf` (SIL OFL
  licence, with the licence text next to the fonts). Nothing depends on a font on the reader's machine.
- **The visual order is computed:** Arabic joins correctly in a PDF, but the library draws text in
  logical order, so mixed lines (Arabic and Latin) came out reversed. `text-direction.ts` runs the
  Unicode Bidi algorithm and returns the segments in drawing order, reversing the words inside an Arabic
  segment and reversing brackets.
- **The file is stored the first time and served as it is:** the first request renders and stores the
  file in `stored_files` (`entity_type = 'invoice'`) and links it to `invoices.pdf_file_id`; later
  requests return the same bytes, so an invoice a customer downloaded today does not change tomorrow. If
  the file disappears from disk, it is rendered again and recorded in its place.
- **The language comes from `Accept-Language`:** Arabic by default, English when the request asks for
  it. Plan names in the invoice are Arabic from a map in the code (`PLAN_NAMES_AR`) because the database
  holds one name per plan, and a plan not in the map is written under its stored name rather than an
  invented translation.
- **What is on the invoice comes from the invoice row itself:** the numbers, dates, period and line items
  all come from `invoices` and `invoice_line_items`, with no number computed in the view.
- **Fixing the render after deployment:** because the stored file is served as it is, a correction to the
  document's appearance does not reach invoices rendered before it.
  `apps/api/scripts/refresh-invoice-pdfs.ts` clears the link and parks the old file, and the next
  download renders a new copy with the same numbers (it was run once on the development database: nine
  invoices).
- **A character with no glyph:** before drawing, the embedded font is asked about every character; a
  missing character is written to the log with its Unicode code point and the text it came from, once per
  character for the life of the process. The character is **not removed** from the invoice, but there is
  now a trace instead of a silent box nobody notices.
- **Known limits:** the invoice is one page (a long line wraps but the page is not split), and there is no
  company header (logo, address, tax number) because the model has no company data.

### 3.2 The notices

| Percentage | Behaviour |
|------------|-----------|
| 80% or more | an in-app notice to the owner plus a badge in the interface |
| 95% or more | an email notice plus a banner in the application |
| 100% | creation blocked with a clear message plus an upgrade link |
| above 100% (after a plan downgrade) | reading and editing allowed, new creation blocked |

**Implementation state (§3.2):** the percentage and the level are computed in the API once
(`apps/api/src/modules/billing/usage-state.ts`) and reach the interface in `usageState` with the
subscription, so the bar, the badge and the gate that refuses the write all read the same calculation.
- **80% (warning):** a `warning` badge next to the limit plus a coloured bar. Implemented.
- **95% (critical):** a `danger` badge plus a banner at the top of the subscription screen naming the
  limits that were reached. Implemented.
- **100%:** refused with `PLAN_LIMIT_REACHED`, and the message says the plan is what is missing.
  Implemented.
- **Above 100% after a downgrade:** the badge says "plan limit exceeded" and reading and editing still
  work. Implemented.
- **The 95% in-app notice and email:** implemented in `usage-notices.service.ts`, and it runs in the same
  pass that holds the scheduler lock (§2.7). For each company it reads `usageState` per limit, and as
  soon as a limit crosses a level it writes:
  - a row in `usage_notices` under the unique key `(organization_id, limit_kind, level, period_start)`,
    which is what prevents the notice repeating every minute. There are three levels: `warning` at 80%,
    `critical` at 95%, and `exceeded` when usage passes the limit itself (not 95% of 12 out of 3);
  - a `notifications` row for each owner and admin (not every member: the limit is the responsibility of
    whoever can upgrade), under the key `notifications.usage{Level}.{kind}` with the numbers beside it, so
    the bell renders it in the reader's language;
  - an email for `critical` and `exceeded` only, through the same mail driver. **Delivery is recorded, not
    guaranteed:** there is no verified sending domain in this deployment, so the row keeps `email_sent_at`
    or the failure text, and what actually arrives is the in-app notice
    (docs/13-email-delivery.md);
  - the cycle closes when the period changes or the plan changes enough that the limit is crossed again:
    the key carries `period_start`, so the notice returns in the new state instead of staying silent
    forever.

### 3.3 Subscription states

| State | What works | What stops | Data |
|-------|------------|------------|------|
| `trial` | everything | — | everything |
| `active` | everything | — | everything |
| `past_due` | everything plus a clear warning | — (a seven-day grace period) | everything |
| `canceled` | reading and export until the end of the paid period | new creation after the end | everything |
| `expired` | reading and export only | every write and every create | **never deleted** |

**An important decision:** after `expired` there is no data deletion (BIL-10). The account becomes
read-only and shows a banner, and the owner can export everything. Deletion happens only on an explicit,
documented request.

### 3.4 Upgrade and downgrade rules (simulated)

- An upgrade is immediate, and the new period starts on the day of the upgrade.
- A downgrade takes effect at the end of the current period, and if usage is above the new plan's limits
  the block applies to new creation only, with the extra data staying.
- Cancellation means `cancel_at_period_end=true`, not an immediate cut.
- Every change is recorded in `subscription_events` and `audit_logs`.
- There is no real proration in the first version (simulation). If a payment gateway is connected, this is
  where proration belongs.

---

## 4. Notifications

### 4.1 The rule table

| Event | Recipients | Channels | Duplicate prevention |
|-------|------------|----------|----------------------|
| a new ticket | the department manager plus the agents in the department (per preference) | in-app and email | once per ticket per recipient |
| ticket assignment | the assigned agent | in-app and email | once per assignment |
| a new public reply | the assigned agent plus the customer | in-app and email | once per message |
| a new internal reply | the agents taking part in the ticket | in-app | — |
| a state change | the agent plus the customer (for visible states) | in-app | once per change |
| SLA approaching | the agent plus the department manager | in-app | once per type per ticket |
| SLA breached | the agent, the department manager and the owner | in-app and email | once per type |
| a new invitation | the invitee | email | on send and on resend |
| subscription ending | the owner | in-app and email | 7, 3 and 1 day before |
| a payment state change | the owner | in-app and email | once per state change |
| a rating requested | the customer | email | once per ticket |

### 4.2 General rules

- Every notification passes through `notification-rules.ts`; no notification is written by hand in
  another service.
- The user's preferences (`notification_preferences`) control the channels, but **security and account
  notifications cannot be turned off**.
- The notification is written to the database first, then recorded in `outbox_events`, and the worker
  sends it. An email failure never blocks the in-app notification.
- A notification to another company is a serious bug (ISO-20), and the service takes `organizationId`
  from the context, not from the event.
- Email is in the recipient's language (`users.locale`), and templates are bilingual with translation
  keys rather than hardcoded text.

---

## 5. Auditing

| Recorded | Data | Not recorded |
|----------|------|--------------|
| sign-in and sign-out | actor, IP, user agent, the outcome of the attempt | the password, the token |
| user create, edit, deactivate | before and after for the important fields (role, state, department) | the password hash |
| a role's permissions changed | before and after for the set of keys | — |
| ticket assignment | the from and to membership | — |
| state or priority change | from and to | — |
| a customer edit | only the fields that changed | full internal notes (it records "note created" without the text) |
| company settings changed | the fields that changed | — |
| subscription change | from and to plan and state | payment data |
| platform operations | the actor (Super Admin) plus the affected company | — |

**Rules:**
- It is written in the same transaction: if the operation fails, there is no false record.
- Append-only: no update or delete from the application (the database privilege prevents it).
- `request_id` ties the record to the request and to the log.
- Reading the log needs `audit_logs.view`, and export is allowed to the owner.
- Retention: two years by default, configurable per company.

---

## 6. Customer satisfaction (CSAT)

- The rating request is sent after `resolved` (not `closed`), once.
- The link carries a hashed token (`request_token_hash`) valid for 30 days, tied to the ticket and the
  customer.
- One rating per ticket (`unique(ticket_id)`).
- A customer cannot rate a ticket that is not theirs (CSAT-06).
- **The organization switch (11 December 2026):** `organizations.csat_enabled`. When it is off: no
  rating-request row is created, no email is sent, the portal returns `canRate: false` and
  `enabled: false`, and `POST /portal/tickets/:id/rate` refuses with `CSAT_DISABLED` — so the request
  really does not reach the customer, rather than a hidden button
  (`test/csat-toggle.e2e-spec.ts`).
- A rating cannot be changed after submission; if it is wrong, the owner can hide an abusive rating
  (with a record).
- The average rating and the satisfaction percentage are computed on the ratings inside the same period
  and filter as the report.

**Implementation state (§6):** implemented in `apps/api/src/modules/csat/csat.service.ts`:
- The request opens on `resolved` from `changeStatus` (not `closed`), and what is stored is a hashed
  token (sha256) valid for 30 days; the token itself is never stored. `unique(ticket_id)` is what
  prevents a second request if the ticket is opened and resolved again.
- The customer rates from the portal: `GET /portal/tickets/:id/rating` (the rating state) and
  `POST /portal/tickets/:id/rate` under `portal.csat.submit`. A ticket that is not theirs is 404, a
  second rating is 409 `CSAT_ALREADY_RATED`, and a value outside 1 to 5 is 400.
- The dashboard returns `csat: {responses, average, satisfactionPercent}` for the last 30 days, and
  hidden ratings (`hidden_at`) are excluded from the calculation.
- A rating cannot be changed after submission; hiding an abusive rating is recorded in the table
  (`hidden_at`, `hidden_by_user_id`), and the owner's hiding interface is not built yet.

---

## 7. Knowledge base

- Every article has translations (`article_translations`), and each translation has its own `status`.
- Publishing requires a title, content, a category and a slug unique within the language.
- An article can be published in one language and a draft in the other, which is allowed and deliberate
  (KB-10).
- Archiving hides the article from the portal only; old links return a "not available" page rather than
  a silent 404.
- Content is sanitised on the backend before storage (the same XSS rule).

---

## 8. Deletion and deactivation

| Entity | Rule |
|--------|------|
| a department with open tickets | deletion forbidden; the tickets have to be moved or closed first (DEP-07) |
| a department with closed tickets | deactivated, not deleted, and the tickets keep the department name historically |
| the last active Owner | deactivating or changing their role is forbidden (USR-11) |
| a user with assigned tickets | deactivation only; the tickets move to a "needs assignment" list |
| a customer with tickets | deactivation only; the tickets stay |
| a custom role in use | deactivation only |
| a plan with subscriptions | deactivation only |
| a company | archiving only (deletion from the application is forbidden) |
| a ticket | soft delete by the owner only; a final delete is an administrative command |

---

## 9. File and search rules

**Files:**
- Allowed types: images (`png`, `jpg`, `webp`, `gif`), documents (`pdf`, `docx`, `xlsx`, `csv`, `txt`),
  archives (`zip`) — and the list is configurable.
- Forbidden: `exe`, `dll`, `bat`, `cmd`, `sh`, `js`, `msi`, `scr`, `ps1` and any executable MIME type.
- Limit: 25 MB per file, adjusted per plan.
- The type is sniffed from the bytes (`file-type`), and the original name is for display only.
- A file is not downloadable before `available`.

**Search:**
- It searches tickets, customers, users, conversations and articles — all inside the company.
- Results are filtered by permission and scope **before** ranking and pagination.
- The minimum query length is two characters. The maximum is 50 results per type.
- Arabic search: `unaccent` plus `pg_trgm` plus normalisation of alef, hamza and taa marbuta
  (`أ إ آ` to `ا`, `ة` to `ه`, `ى` to `ي`).

---

## 10. Open business-rule decisions

| # | Point | Proposal | Needs approval? |
|---|-------|----------|-----------------|
| BRL-01 | the automatic close delay after resolution | 72 hours | yes |
| BRL-02 | the customer's reopen grace period | 14 days | yes |
| BRL-03 | a priority change recalculates the SLA from the creation time | yes (fairest to the customer) | yes |
| BRL-04 | `pending` pauses the clock by default | yes, and configurable per policy | yes |
| BRL-05 | plan limits are enforced in the backend only, or also warned about in the interface | both | no |
| BRL-06 | the ticket limit is monthly | yes | yes |
| BRL-07 | the `past_due` grace period | 7 days | yes |
