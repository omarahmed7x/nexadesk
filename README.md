# NexaDesk

Multi-tenant helpdesk platform for support teams. Arabic-first with a full English interface,
RTL and LTR as equal first-class directions, light and dark themes.

This repository is being built phase by phase. What exists today: identity and multi-tenancy,
customers, departments, tickets with messages, notes and attachments, conversations, the customer
portal, the SLA engine with configurable business hours, the knowledge base, the dashboard, reports,
and billing with plans, invoices and a simulated payment. Product areas still missing are listed at
the bottom of this file, and the phase table below says what each phase still owes.

## Where the project is

| Phase | Scope | Status |
|-------|-------|--------|
| 0 | Requirements inventory, architecture, database design, permission matrix, business rules, roadmap | Done, reviewed and approved before any code |
| 1 | Monorepo, Docker, design tokens, Arabic and English with RTL/LTR, themes, app shell, `/health` | Done |
| 2 | Identity and multi-tenancy: registration, sign-in, refresh, email verification, password reset, sessions, invitations, roles, permissions, tenant isolation proven by tests | Done |
| 3 | Support foundation: customers, departments, tickets, ticket messages, internal notes, attachments, activity feed, row-level security on every ticket table | Done |
| 4 | Conversations: threads, messages, unread state, assignment, closing, live delivery, in-app notifications, files on messages, retry after a failed send, Redis across instances. Customer portal: sign-in, password reset, ticket list and detail, unread indicator, help pages | Done |
| 5 | SLA engine, configurable business hours and holidays, knowledge base, and CSAT (rating request on resolve, one rating per ticket from the portal, average on the dashboard) | Done |
| 6 | Analytics: dashboard and reports (ticket volume, SLA compliance, breach log), with the ticket and SLA reports downloadable as CSV behind `reports.export` | Done |
| 7 | Business management: plans, subscription, invoices and simulated payment, settings, and the append-only audit log with its screen. Platform administration (organizations across tenants) is not built | In progress |
| 8 | Quality and security hardening | Planned |
| 9 | Production readiness: CI/CD, deployment, final documentation | Planned |

`docs/` is the design the code follows, and it is the source of truth for every decision:
`docs/README.md` is its index, `docs/10-roadmap.md` is the phase plan with exit criteria,
`docs/03-database.md` and `docs/04-security.md` are the schema and the isolation model. The
documents are written in Arabic, like the rest of the project's reports. `docs/reports/` holds
the report written at the end of each finished phase, so what was built in a phase can be read
next to the design it was built from.

## Stack

| Layer | Choice |
|-------|--------|
| Web | React 19, TypeScript, Vite 7, Tailwind CSS 4 (CSS-first tokens), React Router 7, TanStack Query, zustand, i18next |
| API | NestJS 11, Prisma 6, PostgreSQL 16, Redis 7, Zod env validation, pino logging, Swagger |
| Monorepo | pnpm workspaces, TypeScript project references |
| Runtime | Docker Compose (PostgreSQL, Redis, one-shot migrate, API, web, Mailpit for development) |

## Layout

```
apps/
  api/                 NestJS API
    prisma/            schema, migrations, seed (permissions catalogue + role templates)
    src/common/        error envelope, request id middleware
    src/config/        environment validation
    src/database/      Prisma and Redis providers with honest health probes
    src/health/        /health, /health/live, /health/ready
    test/              e2e tests
  web/                 React application
    src/app/           providers and router
    src/components/ui/ primitives (button, card, badge, dropdown, empty state, ...)
    src/features/      one folder per product area
    src/i18n/          ar + en, 14 namespaces
    src/layouts/       app shell: sidebar, top bar, breadcrumbs
    src/stores/        persisted UI preferences (theme, locale, time zone)
    src/styles/        design tokens and base layer
packages/
  shared/              types and constants shared by both apps (locales, permissions, domain types)
  config/              Tailwind preset consumed by the web app
docker/                Dockerfiles and nginx config
docs/                  Phase 0 architecture, database, security, design and roadmap documents
```

## Run it with Docker (primary path)

```bash
cp .env.example .env
# then edit .env: a real POSTGRES_PASSWORD, and JWT_ACCESS_SECRET (at least 32 characters,
# `openssl rand -base64 48`). The API refuses to boot without the secret.
docker compose up --build
```

| Service | URL |
|---------|-----|
| Web | http://localhost:3000 |
| API | http://localhost:4000/api/v1 |
| API docs (Swagger) | http://localhost:4000/api/docs |
| Health | http://localhost:4000/api/v1/health |
| Mailpit (dev profile) | http://localhost:8025 |

**This path has not been run in the environment the project was built in** (no Docker daemon was
available there). Everything reported as tested, including the end-to-end suites and the
from-zero database proof, was run on the non-Docker path below. Treat the compose file as
written and reviewed, not as verified.

The `migrate` service applies committed migrations once and exits; `api` starts only after it
finishes and PostgreSQL and Redis report healthy. To include Mailpit:

```bash
docker compose --profile dev up --build
```

## Run it without Docker (emergency path)

Needs Node 22+, pnpm 9, a PostgreSQL 16 server and a Redis server.

```bash
pnpm install
cp apps/api/.env.example apps/api/.env     # point DATABASE_URL and REDIS_URL at your servers
pnpm --filter @nexadesk/shared build
pnpm --filter @nexadesk/api exec prisma migrate deploy
pnpm --filter @nexadesk/api prisma:seed
pnpm dev                                   # api on :4000, web on :3000 (Vite proxies /api)
```

## Checks

```bash
pnpm -r typecheck
pnpm -r test          # shared: unit, api: unit, web: unit (i18n parity, formatting, direction)
pnpm --filter @nexadesk/api test:e2e
pnpm build
```

**Point the end-to-end suite at a database of its own.** It does not mock the database: every run
registers real organizations and writes real tickets, invoices and breach rows. Running it against
a database you care about fills that database with test organizations. Export `DATABASE_URL`,
`REDIS_URL` and `JWT_ACCESS_SECRET` for the test process (the API does not read a `.env` file
there), create an empty database for it, and let `prisma migrate deploy` build the schema first.

## Conventions

- Components reference semantic tokens (`--bg-surface`, `--text-primary`), never raw hex.
- Layout uses logical properties (`inline-start`, `padding-inline`), so RTL needs no mirrored CSS.
- Every user-facing string lives in `apps/web/src/i18n/locales/{ar,en}/`; the two locales must
  have identical keys, and a unit test enforces it.
- Numbers stay Western Arabic digits in the Arabic interface by default.
- Errors return one envelope: `{ error: { code, message, details?, requestId } }`.

## Authentication and email verification

Sign-in is refused until the address is confirmed. `POST /auth/register` creates the
organization and sends a confirmation link; it does not sign anybody in.

- The link is a single-use token, stored only as a SHA-256 hash, valid for 24 hours.
  Issuing a new link retires every earlier unused link for that account.
- `POST /auth/resend-verification` takes the email address, not a session, because the
  person cannot sign in yet. It answers the same way whether the address exists, is
  already confirmed, or asked again within the one-minute cooldown.
- Confirming an address never changes the account status, so a suspended member stays
  suspended.
- Accepting an invitation counts as confirming the address: the invitation link was
  delivered to that mailbox and works once.
- Accounts that existed before this rule were backfilled as confirmed by migration
  `20261209142000_require_email_verification`, so existing administration accounts keep
  working. New accounts start unconfirmed.

## Demo data for a review environment

`seed.ts` is production-safe: the permission catalogue and the five role templates, nothing
else. A separate command builds one organization with Arabic and English customers,
departments and tickets so every screen has real rows:

```bash
DEMO_PASSWORD='at least twelve characters' pnpm --filter @nexadesk/api prisma:seed:demo
```

It refuses to run without `DEMO_PASSWORD`, and it does nothing if the organization already
exists. Two accounts are created: `demo.owner@nexadesk.dev` (owner) and
`demo.agent@nexadesk.dev` (agent).

## Ticket rules that are enforced, not just displayed

The lifecycle lives in `apps/api/src/modules/tickets/domain/ticket-state.machine.ts` and
`docs/06-business-rules.md` §1.2 is its only source. A move that is not in that table is
refused with `TICKET_INVALID_TRANSITION` (409); resolving needs a public reply, waiting on
someone needs a reason, and a stale `version` is refused with `TICKET_CONFLICT`. The ticket
number comes from a per-organization counter row locked inside the creating transaction.

Internal notes never leave the team: they are filtered on the server for any caller without
`tickets.note.internal`, not hidden by the screen.

Conversations are the second inbox next to tickets: `conversations`, `conversation_participants`,
`conversation_messages` and `conversation_read_states` all carry their row-level security policy
from the migration that created them. `clientMessageId` is unique per conversation, so a retry or
a reconnect stores a message once. Unread counts are kept per member in a read-state row and
cleared by `POST /conversations/:id/read`; a closed conversation refuses new messages with
`CONVERSATION_CLOSED`.

Files on a message live in `message_attachments`, which carries the same row-level security as
the conversation tables. The composer uploads with the paperclip, holds the file ids until the
message is sent, and each bubble renders its files as a chip that downloads them. One note about
this environment: the local development database here received that migration by hand and the row
was recorded in `_prisma_migrations`, so it differs from a clean deploy only in how the SQL arrived;
`prisma migrate deploy` applies the same file on a fresh database. `POST /conversations/:id/attachments` stores the bytes and returns a file
id, `POST /conversations/:id/messages` links those ids to the message, and the download route serves
them back only after the tenant check. A file uploaded in one conversation cannot be linked to a
message in another: the send answers `ATTACHMENT_NOT_FOUND`.

Live delivery runs over Socket.IO on the `/realtime` namespace (`apps/api/src/gateways/`). A socket
authenticates with the same access token a request uses, either from the handshake token or the
session cookie, and every handler runs inside that socket's tenant context, so a socket cannot read
a conversation its organization cannot read: joining another organization's thread answers
`CONVERSATION_NOT_FOUND`. `message:send` stores through the same service as the REST endpoint, so a
resend with the same `clientMessageId` after a reconnect returns the stored message and broadcasts
nothing. The screen re-joins the open thread on every reconnect, which is what keeps events flowing
after a dropped connection.

A socket can only join a room once the server has finished authenticating it, so the screen joins
the open thread on the gateway's `realtime:ready` event and again on every reconnect. Joining earlier
looks like it works and silently leaves the socket out of the room, which is why the rule is written
down here.

Notifications are stored per recipient in `notifications` (with its own row-level security) and
pushed over the same socket to that member's open sessions. A new conversation message notifies the
members who take part in the thread or who have opened it before, never the sender. The row holds an
i18n key and its values instead of a sentence, so the client renders it in Arabic or English, and
`expires_at` carries the 90-day retention from the database design. `GET /notifications`,
`/notifications/unread-count`, `PATCH /notifications/:id/read`, `POST /notifications/read-all` and
`DELETE /notifications/:id` are live.

The bell in the top bar shows the unread count and the latest notifications, renders each row from
its key and values, marks one read on open, and offers mark-all-read. The page shares a single socket
between the bell and the open screen, so one tab counts as one connection for presence and rooms.

Rooms and presence are shared through Redis, so two API instances see each other's sockets. The
socket server uses the Redis adapter, and a member's online state is a set of socket ids per member
in Redis rather than a map in one process: two tabs on one instance and one tab on another all count
as three connections for the same member. Presence keys expire after twelve hours and are refreshed
while the socket answers, so a crashed instance stops showing a member online instead of leaving the
entry forever. `apps/api/scripts/cross-instance-proof.mjs` proves the cross-instance path with two
running instances: a socket on the second instance receives a message written through the first.

A message is published from the service, not from the socket handler, so a message written over REST
also reaches open screens. Before that change a REST write stored the row and told nobody, which was
silent and wrong; the realtime test suite now covers it.

Known limits, stated rather than implied: a notification is raised only for a new conversation
message, nothing is sent by email, and nothing reaches a customer until the portal chat exists. A
member who closes their laptop without a clean disconnect stays online until the presence key
expires.

Tags are organization-wide: `ticket_tags` holds the name and colour, `ticket_tag_links` joins a
tag to a ticket, and both carry their row-level security policy from the migration that created
them. The ticket list filters on `?tagId=`, a tag name is unique per organization (`TAG_EXISTS`),
and assigning tags records a `tags_changed` entry in the ticket's activity feed. There is no
separate tag permission in the catalogue, so creating a tag and changing a ticket's tags both
need `tickets.update`.

## Not built yet

In roadmap order: the SLA timer engine, conversations (Phase 4), notifications and
queues (Phase 5), knowledge base (Phase 6), reports (Phase 8), billing (Phase 9), and the
remaining tables that still need their row-level security policy.

SLA work starts with the arithmetic, because that is where the rules live: `apps/api/src/modules/sla/business-calendar.ts`
adds working minutes in the calendar's own timezone rather than a fixed offset, so a target that
crosses a daylight-saving change still ends at the same local hour, and a target that spills past the
end of a day continues into the next working day. Holidays and weekend days are skipped. Eight unit
tests cover the cases written in `docs/06-business-rules.md` §2: after hours, end-of-day spill, a
declared holiday, a weekend, the DST change in Africa/Cairo, and the always-on calendar.

The tables exist and are isolated per organization: `sla_policies` holds the targets for each
priority, `sla_tracking` holds one row per ticket with the computed due dates and state, and
`sla_breaches` records a missed target once per type. Each one carries row-level security in the
migration that created it and is registered as a tenant model.

Ticket creation now computes and stores the two deadlines from the policy that matches the
priority, falling back to the organization's default policy, and the ticket detail returns the SLA
(policy name, both deadlines, when the first reply and the resolution happened, and the state).
A ticket with no policy simply has no SLA instead of failing.

Business hours are not configurable yet, so the calendar counts every minute in `Africa/Cairo`; that
is the one place where the current behaviour is deliberately simpler than the rules document.

The clock now moves on its own. `apps/api/src/modules/sla/sla-state.ts` turns the two deadlines
into a state (`ok`, `at_risk` inside the last hour, `breached`, `met`) and
`sla-sweep.service.ts` records a breach once per type, moves the state and emits `sla:warning`
and `ticket:updated` to the organization. `SlaSchedulerService` runs that sweep inside the API
process every `SLA_SWEEP_INTERVAL_SECONDS` (default 60, minimum 5); it skips paused rows and never
stacks a second pass on top of a slow one. One instance sweeps at a time: the pass holds a Redis
lock with a lease, a pass that cannot take it skips the tick, and the lock is released by
compare-and-delete so a pass that overran its lease cannot free the next one's. A pass stops
starting new organizations after `SLA_SWEEP_MAX_PASS_MS` (default 20000) and stores the
organization it stopped at as a cursor, so the next pass resumes after it instead of restarting
from the top; every pass records when it ran, how long it took, how many organizations and
breaches it saw, whether it was truncated and the last failure. `GET /sla/sweep/status` reports
that record, and `POST /sla/sweep` runs the same pass on demand.

The deadline follows the ticket: the first public reply stops the first-response clock (and records
a late one as a breach), `pending` pauses the clock when the policy's `pause_on_pending` is on and
resuming adds the paused seconds back onto both targets, resolving or closing sets `met`, and
reopening puts the ticket back under evaluation. `GET /sla/breaches` lists what was missed.

Configurable business hours and holidays exist (`GET/PUT /sla/policies/:id/calendar`, and adding a
holiday re-plans the open tickets), and the SLA numbers are reported on the reports screen.

Changing a ticket's priority re-plans both deadlines from the ticket's creation time under the
policy the new priority matches (`PATCH /tickets/:id/priority`), records the move in the activity
feed, and keeps any breach already recorded: that is history, not current state.

The audit log records who changed what for tickets, customers, members, roles and SLA policies,
and the screen reads it behind `audit_logs.view`. The table is append-only by grant: the
application role holds SELECT and INSERT and nothing else, so no code path can edit or delete an
entry.

What is not built yet, and is therefore not claimed: a dedicated worker process for the sweep (it
runs inside the API process; the lock, the cursor and the run record are what make moving it to a
worker safe later), a real
payment provider (payments are simulated and say so), tax rules per country (the
rate is a constant), and manual retry of a failed email from the interface.

Plan usage warnings are built (docs/06 §3.2): crossing 80%, 95% or the limit itself writes a
`usage_notices` row, one in-app notification per owner and admin that the bell shows in their own
language, and an email for the 95%/exceeded levels through the existing mail driver. The email is
recorded, not delivered: this deployment has no verified sending domain, so the driver writes an
`email_deliveries` row and the notice keeps `email_sent_at` or the failure beside it. The in-app
notice is the part that actually reaches a person today.
