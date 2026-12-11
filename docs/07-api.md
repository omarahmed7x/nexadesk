# 07 — API design

**Source:** PART 27 (the reference specification), PART 26 (layers), PART 13 (Socket.IO), PART 20
(webhooks).
**Related:** permissions in `05-permissions.md`, rules in `06-business-rules.md`.

---

## 1. Conventions

| Item | Decision |
|------|----------|
| Base path | `/api/v1` |
| Transport | JSON only (`application/json`), except uploads (`multipart/form-data`) |
| Authentication | an `access_token` cookie (HttpOnly) plus an `X-CSRF-Token` header on mutating requests |
| Company | from the token; passing it in the path or the body is forbidden |
| Pagination | `?page=1&pageSize=20` (maximum 100) |
| Sorting | `?sort=-created_at,priority` (a minus sign means descending) |
| Filtering | `?filter[status]=open&filter[priority]=high,critical&filter[created_at][gte]=2026-12-01` |
| Search | `?q=` on resources that have search |
| Fields | `?include=customer,assignee` to load only the relations asked for |
| Time | ISO 8601 in UTC, displayed on the client in the user's time zone |
| Language | an `Accept-Language: ar` or `en` header for error messages and templates |
| Errors | `{ error: { code, message, details?, requestId } }` |
| Idempotency | an `Idempotency-Key` header required on sensitive and money creation routes |
| Status | 200/201/204 for success, 400/401/403/404/409/422/429/500 for errors |
| Documentation | Swagger at `/api/docs` (closed in production except to a platform account) |

**The 404-not-403 rule:** any entity that does not exist **or** is outside the user's scope returns
404. The reason: 403 confirms the row exists, and that is an information leak (T-02).

---

## 2. Error code catalogue

| Code | HTTP | Meaning |
|------|------|---------|
| `AUTH_INVALID_CREDENTIALS` | 401 | wrong email or password |
| `AUTH_TOKEN_EXPIRED` | 401 | the token has expired |
| `AUTH_REFRESH_REUSED` | 401 | refresh reuse — every session was revoked |
| `AUTH_ACCOUNT_LOCKED` | 423 | the account is temporarily locked |
| `AUTH_EMAIL_NOT_VERIFIED` | 403 | the email is not verified |
| `TENANT_REQUIRED` | 400 | a company route with no company in the context |
| `TENANT_FORBIDDEN` | 403 | the membership is inactive or the company is suspended |
| `PERMISSION_DENIED` | 403 | the permission is missing |
| `PLAN_LIMIT_REACHED` | 403 | this write would exceed a plan limit. The response carries `details: { kind, used, limit, plan }` where `kind` is one of `users`/`customers`/`tickets`/`storage`. An organization with no active subscription is not refused |
| `NOT_FOUND` | 404 | not found, or out of scope |
| `VALIDATION_FAILED` | 422 | invalid input plus field details |
| `TICKET_INVALID_TRANSITION` | 409 | a state transition that is not allowed |
| `TICKET_CONFLICT` | 409 | a concurrent edit (optimistic lock) |
| `DEPARTMENT_HAS_ACTIVE_TICKETS` | 409 | department deletion refused |
| `LAST_OWNER_PROTECTED` | 409 | deactivating the last owner is refused |
| `PLAN_LIMIT_EXCEEDED` | 402 | a plan limit was exceeded |
| `SUBSCRIPTION_READ_ONLY` | 402 | the subscription has ended |
| `FILE_TYPE_NOT_ALLOWED` | 422 | a forbidden file type |
| `FILE_TOO_LARGE` | 413 | the file is too large |
| `FILE_NOT_READY` | 409 | the file is still being scanned |
| `IDEMPOTENCY_CONFLICT` | 409 | the same key with a different request |
| `RATE_LIMITED` | 429 | a rate limit was exceeded |
| `CSRF_INVALID` | 403 | an invalid CSRF token |
| `SLA_POLICY_MISSING` | 409 | a priority with no active policy |
| `INVITATION_INVALID` | 410 | an invitation that expired, was revoked, or was used |
| `WEBHOOK_SIGNATURE_INVALID` | 400 | a wrong webhook signature |
| `INTERNAL_ERROR` | 500 | an unexpected error (details in the log only) |

---

## 3. Routes

**The "permission" column:** the permission required; `—` means a public route or authentication
only.

### 3.1 Authentication

| Method | Path | Permission | Purpose |
|--------|------|------------|---------|
| POST | `/auth/register` | — | register a company and its owner (nine steps in one transaction) |
| POST | `/auth/login` | — | sign in plus cookies |
| POST | `/auth/logout` | authenticated | end the session |
| POST | `/auth/refresh` | refresh cookie | rotate the token pair |
| POST | `/auth/forgot-password` | — | always the same response |
| POST | `/auth/reset-password` | token | set a new password and revoke sessions |
| POST | `/auth/verify-email` | token | confirm the address |
| POST | `/auth/resend-verification` | authenticated | send the link again |
| GET | `/auth/sessions` | authenticated | active sessions |
| DELETE | `/auth/sessions/:id` | authenticated | revoke a session |
| GET | `/auth/me` | authenticated | the user, the companies and the permissions |

### 3.2 Organization, membership and invitations

| Method | Path | Permission | Purpose |
|--------|------|------------|---------|
| GET | `/organizations/current` | `settings.view` | the company record |
| PATCH | `/organizations/current` | `settings.manage` | edit the company record |
| GET | `/organizations/current/settings` | `settings.view` | the settings |
| PATCH | `/organizations/current/settings` | `settings.manage` | edit the settings |
| GET | `/organizations/members` | `memberships.view` | members |
| POST | `/organizations/invitations` | `users.invite` | invite |
| GET | `/organizations/invitations` | `users.invite` | pending invitations |
| POST | `/organizations/invitations/:id/resend` | `users.invite` | send again |
| DELETE | `/organizations/invitations/:id` | `users.invite` | revoke |
| POST | `/invitations/:token/accept` | — | accept an invitation |
| GET | `/organizations/usage` | `billing.view` | usage against the limits |

### 3.3 Users and roles

| Method | Path | Permission | Purpose |
|--------|------|------------|---------|
| GET | `/users` | `users.view` | the list plus filters |
| POST | `/users` | `users.create` | create |
| GET | `/users/:id` | `users.view` | detail |
| PATCH | `/users/:id` | `users.update` | edit |
| PATCH | `/users/:id/status` | `users.deactivate` | deactivate or reactivate |
| PATCH | `/users/:id/role` | `users.role.assign` | change the role |
| PATCH | `/users/:id/departments` | `users.department.assign` | departments |
| GET | `/users/:id/activity` | `users.activity.view` | activity |
| GET | `/roles` | `roles.view` | roles |
| POST | `/roles` | `roles.create` | a custom role |
| PATCH | `/roles/:id` | `roles.update` | edit |
| DELETE | `/roles/:id` | `roles.delete` | delete or deactivate |
| GET | `/permissions` | `permissions.view` | the permission catalogue |

### 3.4 Departments and customers

| Method | Path | Permission | Purpose |
|--------|------|------------|---------|
| GET | `/departments` | `departments.view` | the list |
| POST | `/departments` | `departments.create` | create |
| GET | `/departments/:id` | `departments.view` | detail plus members |
| PATCH | `/departments/:id` | `departments.update` | edit |
| DELETE | `/departments/:id` | `departments.delete` | deactivate (after checking tickets) |
| POST | `/departments/:id/members` | `departments.members.manage` | add a member |
| DELETE | `/departments/:id/members/:membershipId` | `departments.members.manage` | remove a member |
| GET | `/customers` | `customers.view` | the list |
| POST | `/customers` | `customers.create` | create |
| GET | `/customers/:id` | `customers.view` | the profile |
| PATCH | `/customers/:id` | `customers.update` | edit |
| PATCH | `/customers/:id/status` | `customers.deactivate` | deactivate |
| GET | `/customers/:id/tickets` | `tickets.view` | the customer's tickets |
| GET | `/customers/:id/conversations` | `conversations.view` | their conversations |
| GET | `/customers/:id/activity` | `customers.view` | activity |
| GET | `/customers/:id/notes` | `customers.note.view` | notes |
| POST | `/customers/:id/notes` | `customers.note.create` | a note |
| GET | `/customers/export` | `customers.export` | export (a job) |

### 3.5 Tickets

| Method | Path | Permission | Purpose |
|--------|------|------------|---------|
| GET | `/tickets` | `tickets.view` | the list plus filters and sorting |
| POST | `/tickets` | `tickets.create` | create |
| GET | `/tickets/:id` | `tickets.view` | detail |
| PATCH | `/tickets/:id` | `tickets.update` | edit (with `version`) |
| PATCH | `/tickets/:id/status` | `tickets.update` | change state (through the matrix) |
| PATCH | `/tickets/:id/priority` | `tickets.update` | priority plus SLA recalculation |
| POST | `/tickets/:id/assign` | `tickets.assign` | assign |
| POST | `/tickets/:id/assign-me` | `tickets.assign.self` | assign to me |
| POST | `/tickets/:id/transfer` | `tickets.transfer` | move to another department |
| POST | `/tickets/:id/replies` | `tickets.reply` | a public reply |
| POST | `/tickets/:id/internal-notes` | `tickets.note.internal` | an internal note |
| GET | `/tickets/:id/messages` | `tickets.view` | messages (with internal filtering) |
| GET | `/tickets/:id/activities` | `tickets.view` | activity |
| POST | `/tickets/:id/attachments` | `tickets.attachment.upload` | an attachment |
| POST | `/tickets/:id/resolve` | `tickets.resolve` | resolve |
| POST | `/tickets/:id/close` | `tickets.close` | close |
| POST | `/tickets/:id/reopen` | `tickets.reopen` | reopen |
| GET | `/tickets/:id/sla` | `sla.view` | SLA state plus the remaining time |
| POST | `/tickets/bulk` | `tickets.bulk` | a bulk action |
| GET | `/tickets/export` | `tickets.export` | CSV export |
| GET | `/tickets/filters` | `tickets.view` | saved filters |
| POST | `/tickets/filters` | `tickets.filters.save` | save a filter |
| DELETE | `/tickets/filters/:id` | `tickets.filters.save` | delete a filter |

### 3.6 Conversations

| Method | Path | Permission | Purpose |
|--------|------|------------|---------|
| GET | `/conversations` | `conversations.view` | the list |
| POST | `/conversations` | `conversations.create` | start a conversation |
| GET | `/conversations/:id` | `conversations.view` | detail |
| GET | `/conversations/:id/messages` | `conversations.view` | messages (paginated) |
| POST | `/conversations/:id/messages` | `conversations.create` | send (with `clientMessageId`) |
| POST | `/conversations/:id/read` | `conversations.view` | mark as read |
| POST | `/conversations/:id/assign` | `conversations.assign` | assign |
| POST | `/conversations/:id/close` | `conversations.close` | close |

### 3.7 Notifications and personal settings

| Method | Path | Permission | Purpose |
|--------|------|------------|---------|
| GET | `/notifications` | authenticated | the list plus the unread count |
| GET | `/notifications/unread-count` | authenticated | the counter |
| PATCH | `/notifications/:id/read` | authenticated | mark one as read |
| POST | `/notifications/read-all` | authenticated | mark all as read |
| DELETE | `/notifications/:id` | authenticated | delete |
| GET | `/me/preferences` | authenticated | notification preferences |
| PATCH | `/me/preferences` | authenticated | edit the preferences |
| PATCH | `/me/profile` | authenticated | name, avatar, phone |
| PATCH | `/me/password` | authenticated | password |
| PATCH | `/me/locale` | authenticated | language and time zone |

### 3.8 SLA and knowledge base

| Method | Path | Permission | Purpose |
|--------|------|------------|---------|
| GET | `/sla/policies` | `sla.view` | policies |
| POST | `/sla/policies` | `sla.manage` | create |
| PATCH | `/sla/policies/:id` | `sla.manage` | edit (recalculates the open tickets) |
| DELETE | `/sla/policies/:id` | `sla.manage` | deactivate |
| GET/PUT | `/sla/policies/:id/business-hours` | `sla.manage` | the working calendar |
| GET/POST | `/sla/policies/:id/holidays` | `sla.manage` | holidays |
| DELETE | `/sla/policies/:id/holidays/:holidayId` | `sla.manage` | delete a holiday |
| GET | `/sla/breaches` | `sla.view` | breaches — implemented |
| POST | `/customers/:id/portal/invite` | `customers.update` | invite the customer to a real portal account (D-10) — implemented |
| POST | `/portal/accept` | public | set the password from the invitation link, once — implemented |
| POST | `/portal/login` | public | customer sign-in, a token with `scope=portal` plus `customer` — implemented |
| POST | `/portal/password-reset` | public | request a reset link (the same response whether the email has an account or not) — implemented |
| POST | `/portal/password-reset/confirm` | public | set a new password with the token, once, revoking older sessions — implemented |
| GET | `/portal/me` | portal session | the customer, the company and the permissions — implemented |
| POST | `/portal/logout` | portal session | end the session — implemented |
| GET | `/portal/tickets` | `portal.tickets.view.own` | the customer's own tickets — implemented |
| POST | `/portal/tickets` | `portal.tickets.create` | open a ticket from the portal — implemented |
| GET | `/portal/tickets/:id` | `portal.tickets.view.own` | the ticket plus public messages only — implemented |
| POST | `/portal/tickets/:id/messages` | `portal.tickets.reply` | the customer's reply — implemented |
| POST | `/sla/sweep` | `tickets.update` | run the sweep now (the same work the worker does) — implemented |
| GET | `/sla/sweep/status` | `sla.view` | the last sweep with its numbers, the lock, the resume point, and `usageCursor` with `usageOrganizations`/`usageNotices` for the plan-limit check that runs in the same pass — implemented |
| GET | `/knowledge/articles` | `knowledge.view` | articles |
| POST | `/knowledge/articles` | `knowledge.create` | create |
| GET | `/knowledge/articles/:id` | `knowledge.view` | detail plus translations |
| PATCH | `/knowledge/articles/:id` | `knowledge.update` | edit |
| DELETE | `/knowledge/articles/:id` | `knowledge.delete` | soft delete |
| POST | `/knowledge/articles/:id/publish` | `knowledge.publish` | publish one language |
| GET/POST | `/knowledge/categories` | `knowledge.view` / `knowledge.create` | categories |
| POST | `/knowledge/articles/:id/feedback` | `knowledge.feedback` | rate an article |

### 3.9 Reports, billing, auditing, search and files

| Method | Path | Permission | Purpose |
|--------|------|------------|---------|
| GET | `/reports/overview` | `reports.view` | KPIs and charts |
| GET | `/reports/tickets/export.csv` | `reports.export` | the ticket report as CSV: an `ALL` row with the total, then one row per day with activity. UTF-8 with a BOM and CRLF so Excel reads Arabic correctly — implemented |
| GET | `/reports/sla/export.csv` | `reports.export` | the SLA report as CSV: an `ALL` row with the total, then one row per priority — implemented |
| GET | `/reports/tickets` | `reports.view` | the ticket report |
| GET | `/reports/agents` | `reports.view` | agent performance |
| GET | `/reports/sla` | `reports.view` | SLA compliance |
| GET | `/reports/customers` | `reports.view` | the customer report |
| GET | `/reports/departments` | `reports.view` | the department report |
| POST | `/reports/exports` | `reports.export` | request an export (a job) |
| GET | `/reports/exports/:id` | `reports.export` | the export status or link |
| GET | `/billing/plans` | `billing.view` | plans |
| GET | `/billing/subscription` | `billing.view` | the current subscription |
| POST | `/billing/subscribe` | `billing.manage` | subscribe |
| POST | `/billing/upgrade` | `billing.manage` | upgrade |
| POST | `/billing/downgrade` | `billing.manage` | downgrade |
| POST | `/billing/cancel` | `billing.manage` | cancel |
| GET | `/billing/invoices` | `billing.view` | invoices |
| GET | `/billing/invoices/:id/pdf` | `billing.view` | PDF (generated on the server with an embedded Arabic font, stored once and served after that; the language comes from `Accept-Language`) |
| POST | `/billing/simulate-payment` | `billing.manage` | simulate a payment (labelled as a simulation) |
| POST | `/webhooks/payments/:provider` | signature | the webhook |
| GET | `/audit-logs` | `audit_logs.view` | the log |
| GET | `/audit-logs/export` | `audit_logs.view` | export |
| GET | `/search` | authenticated | permission-aware global search |
| POST | `/files` | `files.upload` | upload |
| GET | `/files/:id` | authenticated plus ownership | metadata |
| GET | `/files/:id/url` | authenticated plus ownership | a signed link |
| DELETE | `/files/:id` | `files.delete` | soft delete |
| GET | `/health` `/health/live` `/health/ready` | — | health checks |

### 3.10 Platform (Super Admin) and the portal

| Method | Path | Permission | Purpose |
|--------|------|------------|---------|
| GET | `/platform/metrics` | `platform.metrics.view` | platform metrics |
| GET | `/platform/organizations` | `platform.organizations.view` | companies |
| GET | `/platform/organizations/:id` | `platform.organizations.view` | detail plus usage |
| POST | `/platform/organizations/:id/suspend` | `platform.organizations.manage` | suspend |
| POST | `/platform/organizations/:id/reactivate` | `platform.organizations.manage` | reactivate |
| GET/POST/PATCH | `/platform/plans` `/platform/plans/:id` | `platform.plans.manage` | plans |
| GET/PATCH | `/platform/settings` | `platform.settings.manage` | platform settings |
| GET | `/settings` | `settings.view` | the organization settings that actually exist (`csatEnabled`) — implemented |
| PATCH | `/settings` | `settings.manage` | edit the organization settings — implemented |
| GET | `/platform/audit-logs` | `platform.audit.view` | platform audit |

**Platform routes (11 December 2026, implemented):** `POST /platform/auth/login`,
`GET /platform/metrics`, `GET /platform/organizations`, `GET /platform/organizations/:id`,
`POST /platform/organizations/:id/suspend`, `POST /platform/organizations/:id/reactivate`,
`GET /platform/plans`, `POST /platform/plans`, `PATCH /platform/plans/:id`,
`GET /platform/audit-logs`, `GET /platform/audit-logs/actions`, `GET /platform/settings`,
`PATCH /platform/settings`.
Every route in the table above is implemented except the screens. The agreed shape follows the rules
in docs/04 (T-21) and docs/05 (§2.13):

- **A separate session:** `POST /platform/auth/login` grants an access token with
  `scope: 'platform'`, with no `org` and no `mem`. The session row in `user_sessions` is written with
  `organization_id = NULL` (the column is nullable anyway, and the RLS policy accepts the row because
  `user_id = app.user_id`). That token is refused on any company route
  (`PLATFORM_SESSION_ON_TEAM_ROUTE`), and a company token is refused on a platform route — ISO-16.
- **Permissions:** the six `PLATFORM_PERMISSIONS` are granted to one kind of user only, the one with
  `users.is_platform_admin = true`, because any role inside a company is forbidden `platform.*`
  (ADM-07). Every route still declares its key, so adding management levels later is a one-line
  change.
- **Data access:** `PlatformPrismaService` lives inside the `platform-admin` module alone, and it owns
  the raw client and `withOrganization(id)` for writing inside the target company's scope.
- **Auditing:** every write (suspend, reactivate) is recorded twice: in the target company's audit log
  (`organization.suspended` / `organization.reactivated`) so the trace is visible to the company
  itself, and in `platform_audit_logs` along with plan changes (`plan.created` / `plan.updated`),
  which belong to no single company.
- **Test data and inactive plans (11 December 2026):** `GET /platform/organizations` returns real
  companies only; test companies (`organizations.is_test = true`) are excluded by default and appear
  with `?includeTest=true` from the "show test organizations" switch in the screen.
  `GET /platform/plans` excludes inactive plans by default (`isActive = false`) and they appear with
  `?includeInactive=true`. Company counts in the plans screen and the `/platform/metrics` numbers are
  computed from non-test companies only, and every count inside a company (members, customers,
  tickets, invoices) is read through `withOrganization` because company tables are protected by RLS.
- **The change column in the platform log:** the screen turns `before`/`after` into one short Arabic
  sentence per action (suspend, reactivate, plan, settings) and opens object fields
  (`securityPolicy`, `mailSettings`) one level deep with Arabic names for the values that changed,
  without printing raw jsonb. The application interface is Arabic; the repository prose is English.
- **Sign-in lockout:** `POST /platform/auth/login` follows the same rule as team sign-in: five wrong
  passwords lock the account for 15 minutes. A correct password from an account that is not a
  platform admin is refused without incrementing the lockout counter, so an ordinary user mistyping
  on the platform route does not lock their company account.
- **Settings:** `platform_settings` is one row carrying `default_locale`, `default_theme`,
  `maintenance_mode`, `maintenance_note`, `security_policy` (jsonb), `mail_settings` (jsonb) and
  `updated_by`. The jsonb fields are merged rather than replaced: a request that changes one field
  leaves the rest alone. A new organization takes `default_locale` and `default_theme` from the
  settings at registration (`auth.service.register`).
- **Plan limits are read live:** `PATCH /platform/plans/:id` changes what every organization on that
  plan may do from the next request, which is why the before and after are recorded in the platform
  log.
- **The interface:** there is no platform screen in that slice; the screens need a design review from
  Omar first.
- **Suspension:** it moves the company to `suspended` and cuts all of its current sessions
  (`user_sessions`), so access stops immediately instead of waiting for a token to expire.
- **The token:** a platform session has no refresh token on purpose (15 minutes and it ends) — no
  screen needs rotation yet.
- **Tests:** `test/platform-admin.e2e-spec.ts` covers the separation between the two scopes in both
  directions, the list and the detail, suspension and reactivation, and the trace in the company audit
  log.
- **The first platform admin (operational):** no interface grants the flag, and that is deliberate —
  the first account is created with one command on the database:
  `UPDATE users SET is_platform_admin = true WHERE email = '<email>';`
  The account's address must be verified (`email_verified_at` not null), otherwise sign-in returns
  `INVALID_CREDENTIALS` like any wrong credential. In real operation: register an account, confirm the
  address from the link, then make it a platform admin. After that, every grant or removal of the flag
  happens with the same recorded command and is never available from the application.

| GET | `/portal/tickets` | `portal.tickets.view.own` | my tickets |
| POST | `/portal/tickets` | `portal.tickets.create` | a new ticket |
| GET | `/portal/tickets/:id` | `portal.tickets.view.own` | detail (without internal notes) |
| POST | `/portal/tickets/:id/replies` | `portal.tickets.reply` | a reply |
| GET | `/portal/tickets/:id/rating` | `portal.tickets.view.own` | the rating state: present, available, done — implemented |
| POST | `/portal/tickets/:id/rate` | `portal.csat.submit` | a rating from 1 to 5 with an optional comment, once — implemented |
| GET | `/portal/conversations` | `portal.conversations.view.own` | my conversations |
| GET | `/portal/knowledge` | `portal.knowledge.view` | articles |
| PATCH | `/portal/profile` | `portal.profile.manage` | my details |

**Total:** about 150 routes. PART 27 listed 45 as a reference, and the rest come from the functions
required in the other parts (bulk actions, saved filters, sessions, usage).

---

## 4. The WebSocket contract

**Connecting:** `io("/realtime", { auth: { token } })`. The token is verified before joining any
room, and any failure means an immediate disconnect.

### 4.1 Client to server

| Event | Payload | Acknowledgement |
|-------|---------|-----------------|
| `conversation:join` | `{ conversationId }` | `{ ok, lastEventId }` or `{ ok:false, code }` |
| `conversation:leave` | `{ conversationId }` | `{ ok }` |
| `message:send` | `{ conversationId, clientMessageId, body, attachmentIds[] }` | `{ ok, message }` after the write |
| `message:read` | `{ conversationId, lastMessageId }` | `{ ok }` |
| `typing:start` / `typing:stop` | `{ conversationId }` | — |
| `presence:ping` | `{}` | `{ online: [...] }` |

### 4.2 Server to client

| Event | Room | Payload |
|-------|------|---------|
| `message:new` | `conv:{id}` | the full message plus `eventId` |
| `message:read` | `conv:{id}` | `{ userId, lastMessageId }` |
| `typing` | `conv:{id}` | `{ userId, isTyping }` |
| `presence` | `org:{id}` | `{ userId, status }` |
| `ticket:updated` | `org:{id}` | `{ ticketId, changes }` |
| `notification:new` | `user:{id}` | the notification |
| `sla:warning` | `org:{id}` | `{ ticketId, remainingSeconds }` |

**Rules:** every event carries an `eventId` that increases per conversation (for reconnection), an
entity's data is never broadcast to a user who has not joined its room, and any event carrying an
`organizationId` must match the company room.

---

## 5. Webhooks (payments)

```
POST /api/v1/webhooks/payments/:provider
Headers: X-Signature: t=<ts>,v1=<hmac_sha256(ts + "." + rawBody, secret)>
```

| Item | Decision |
|------|----------|
| Verification | an HMAC signature over the raw body plus a five-minute window |
| Response | 200 immediately after recording, with processing in a queue |
| Duplicates | `unique(provider, provider_ref)` plus `idempotency_key` |
| Source | a payment is never treated as successful because of a frontend response (BIL-14) |
| Events | `payment.succeeded`, `payment.failed`, `payment.refunded`, `subscription.renewed` |
| State now | simulated: `POST /billing/simulate-payment` generates the same event internally under the same contract |

---

## 6. Swagger

- Every route has `summary`, `description`, `tags`, `security`, and a request and response schema
  generated from the same Zod DTOs.
- Examples for every route, in Arabic and English for the messages.
- `openapi.json` is exported in CI and the diff is compared (breaking the contract fails the build).
- The `/api/docs` page is closed in production except to a platform account.

---

## 7. Open API decisions

| # | Point | Proposal | Needs approval? |
|---|-------|----------|-----------------|
| APIQ-01 | REST or GraphQL for mobile | REST | no |
| APIQ-02 | page-number pagination or a cursor for messages | pages for lists, a cursor for messages | no |
| APIQ-03 | a public API for customers | later, outside the first version | yes |
| APIQ-04 | a v2 on a breaking change | yes, with v1 supported for six months | no |

---

**The audit log (11 December 2026):** `GET /audit-logs` (`audit_logs.view`) returns the newest first
with the filters `action`, `entityType`, `entityId`, `actorUserId`, `from`, `to`, `limit`, `offset`
plus `total`, and `GET /audit-logs/actions` returns the actions that actually exist in the company so
the filter never offers empty choices. Writing happens in `AuditService.record` from tickets
(state, priority, assignment), customers (create, edit, deactivate), members (role, status), roles
(create) and SLA policies (edit), and from the subscription (`subscription.started`,
`subscription.upgraded`, `subscription.downgraded`, `subscription.canceled`,
`subscription.cancel_scheduled`, with the plan before and after). The write never fails the request
that caused it: if the table is down a warning is logged and the request continues.

## 5. Implementation state (9–10 December 2026)

The first part of the WebSocket contract is implemented in
`apps/api/src/gateways/realtime.gateway.ts`: `conversation:join`, `conversation:leave`,
`message:send`, `message:read`, `typing:start`, `typing:stop`, `presence:ping`, and the events
`message:new`, `message:read`, `typing`, `presence` and `conversation:updated`.

The rules built and covered by tests in `test/realtime.e2e-spec.ts`:
- the socket verifies through the same path as a request (`AccessContextService`): a live session, an
  active membership, an active company, and permissions read from the same tables;
- every handler runs inside the socket's company context, so another company's conversation returns
  `CONVERSATION_NOT_FOUND` on join;
- `message:send` goes through the same conversations service, so resending with the same
  `clientMessageId` after a reconnect returns the stored message and does not broadcast a new event;
- `typing` carries the member's name (`userName`) so the indicator shows a real name.

**Implemented (10 December 2026):** `ticket:updated` and `sla:warning` are now sent by the SLA engine
(`apps/api/src/modules/sla/sla-sweep.service.ts`) to the company room when the entitlement state
changes. The engine runs from the periodic scheduler inside the API (a Redis lock, a time ceiling, a
cursor, and a record of the last run), and `POST /sla/sweep` runs the same pass on demand. The
separate worker is not wired yet.

**The portal session (10 December 2026):** the token now carries `scope` (`team` or `portal`) and
`customer` for a customer. `JwtAuthGuard` refuses both directions: a customer session on a team route
with `PORTAL_SESSION_ON_TEAM_ROUTE`, and a team session on a portal route with
`TEAM_SESSION_ON_PORTAL_ROUTE`. The request context now carries `customerId`, and the transaction sets
`app.customer_id`, so the restrictive RLS policies close the rows to the customer themself as a second
layer. Customer permissions come from the company's `portal_customer` role, and there is no membership
at all.

**Ticket priority (11 December 2026):** `PATCH /tickets/:id/priority` is implemented
(`tickets.update`, body `{ priority, version }`): it updates the priority, records
`priority_changed` in the ticket activity log, and recalculates both due times from the creation time
under the new policy. A `version` conflict returns `TICKET_CONFLICT`.

**The SLA engine (10 December 2026):** the state is computed in `sla-state.ts` (a pure function:
ok / at_risk / breached / met, with `at_risk` in the last 60 minutes), and the sweep writes the breach
row once per type (`unique(ticket_id, breach_type)`), so a second sweep writes nothing. The due time
follows the ticket: the first public reply stops the first-response clock, resolving or closing makes
it `met`, reopening returns it to evaluation, and `pending` pauses the clock when `pause_on_pending`
is on, with the paused time added back to both due times on resume (SLA-T04/T05). Business hours are
still counted per minute, and the periodic worker is not wired yet.

**Multiple replicas (10 December 2026):** rooms and presence are shared through Redis with
`@socket.io/redis-adapter`, and a member's presence is a set of `socketId`s in Redis
(`nexadesk:presence:user:{org}:{user}`) plus a set of members in the company
(`nexadesk:presence:org:{org}`), not a map inside the process. The keys expire after 12 hours and are
refreshed on every `presence:ping`, so a crashed replica does not leave a member "online" forever. The
proof with two running replicas: `apps/api/scripts/cross-instance-proof.mjs` opens a socket on one
replica and writes the message through the other.

`message:new` and `conversation:updated` are also published from the conversations service rather than
from the socket handler, so a message written over REST reaches the open screens too; before that
change it was stored silently.

**Notifications (10 December 2026):** `GET /notifications`, `GET /notifications/unread-count`,
`PATCH /notifications/:id/read`, `POST /notifications/read-all` and `DELETE /notifications/:id` are
implemented. These routes need a session but no specific permission (`@RequireAuth`), because every
query is confined to the recipient and the database policy repeats the constraint. A notification is
created inside the conversation message send, and the broadcast goes to the user room `user:{id}` as
`notification:created` with the event `notification:new`.
