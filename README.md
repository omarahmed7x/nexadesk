# NexaDesk

A multi-tenant SaaS helpdesk: Arabic-first with full English support, RTL and LTR as equal
first-class directions, light and dark themes. React + NestJS monorepo, PostgreSQL row-level
security for tenant isolation, Redis for queues and live delivery.

![Dashboard](docs/screenshots/02-dashboard-ar.png)

## What it is

NexaDesk is a support platform a company signs up for and runs its whole support operation in:
customers, departments, tickets with conversations and internal notes, SLA policies with business
hours, a customer portal, a knowledge base, CSAT, reports, billing, and a platform administration
area for the operator of the service itself. Every screen exists in Arabic and English, and the
layout is built with logical properties so RTL needs no mirrored CSS.

The project is built phase by phase against a written design. `docs/` is that design, and it is the
source of truth for every decision: the database schema, the isolation model, the permission matrix,
the business rules, and the roadmap with exit criteria.

## Screenshots

| Tickets | Ticket detail |
|---|---|
| ![Tickets](docs/screenshots/03-tickets-ar.png) | ![Ticket detail](docs/screenshots/09-ticket-detail-ar.png) |

| Reports | SLA |
|---|---|
| ![Reports](docs/screenshots/05-reports-ar.png) | ![SLA](docs/screenshots/06-sla-ar.png) |

| Knowledge base | Conversations |
|---|---|
| ![Knowledge base](docs/screenshots/07-knowledge-base-ar.png) | ![Conversations](docs/screenshots/04-conversations-ar.png) |

| English, LTR | Sign-in |
|---|---|
| ![English dashboard](docs/screenshots/08-dashboard-en.png) | ![Sign-in](docs/screenshots/01-login-ar.png) |

Platform administration, the operator side that sits outside any organization:

| Organizations | Plans |
|---|---|
| ![Platform organizations](docs/screenshots/10-platform-organizations-ar.png) | ![Platform plans](docs/screenshots/11-platform-plans-ar.png) |

| Platform settings | Platform audit log |
|---|---|
| ![Platform settings](docs/screenshots/12-platform-settings-ar.png) | ![Platform audit](docs/screenshots/13-platform-audit-ar.png) |

All screenshots are from the running build with the demo organization loaded (see
[Demo data](#demo-data-for-a-review-environment)).

## Stack

| Layer | Choice |
|-------|--------|
| Web | React 19, TypeScript, Vite 7, Tailwind CSS 4 (CSS-first tokens), React Router 7, TanStack Query, zustand, i18next |
| API | NestJS 11, Prisma 6, PostgreSQL 16, Redis 7 (queue and live delivery over ioredis), Zod env validation, pino logging, Socket.IO, Swagger |
| Monorepo | pnpm workspaces, TypeScript project references |

## Architecture

```
apps/web        React app: features/, components/ui, i18n (ar + en), stores, layouts
apps/api        NestJS API: modules/ per product area, prisma/ schema + migrations + seed
  src/common      error envelope, request id
  src/database    Prisma and Redis providers with honest health probes
  src/modules     auth, tickets, conversations, portal, sla, knowledge, reports, billing,
                  platform-admin, mail, audit
packages/shared types and constants shared by both apps (permissions, locales, domain types)
docker/         Dockerfiles and nginx config
docs/           the design the code follows (in English), plus a report per finished phase
```

Three ideas hold the whole thing together:

- **Tenant isolation lives in the database.** Row-level security policies on every tenant table
  read the organization from the connection's session context, so a bug in one query cannot leak
  another company's rows. `docs/12-rls-coverage.md` lists the coverage and a test asserts it.
- **Permissions are server-side.** Routes declare the permission key they need, the service checks
  the scope of what it returns, and the UI only reflects what the server allows.
- **Every mutation is auditable.** The organization audit log and the platform audit trail are
  append-only in the database itself: a trigger refuses UPDATE, DELETE and TRUNCATE for every caller,
  whatever the runtime role is called, and the same migration withdraws those privileges from every
  non-owner role that holds them. Platform-wide actions get their own trail.

## Features that exist

- **Identity and multi-tenancy:** organization sign-up, sign-in with rotating refresh sessions,
  email verification, password reset, invitations, roles and permissions, sessions list.
- **Support:** customers, departments, tickets with public replies and internal notes, attachments,
  tags, priorities, activity feed, assignment rules, CSV export.
- **Conversations:** threads with read state, live delivery over Socket.IO, in-app notifications.
- **Customer portal:** separate sign-in, password reset, ticket list and detail, help pages, CSAT.
- **SLA:** policies, business hours and holidays, first-response and resolution targets, breach log,
  an in-process sweep that marks breaches.
- **Knowledge base:** articles, categories, feedback, portal exposure.
- **Analytics:** dashboard counters and reports (ticket volume, SLA compliance, breaches) with CSV.
- **Business management:** plans with limits, subscription, invoices with a PDF, simulated payment,
  organization settings, append-only audit log.
- **Platform administration:** organizations across tenants, plans, platform settings, platform audit,
  behind a session that is separate from any organization session.
- **Email:** Resend behind a provider interface, with a queue, backoff retries, per-attempt delivery
  state, webhooks for delivered/bounced/complained, and redaction so tokens never reach the log.
- **Department ticket scope:** a member sees the tickets assigned to them plus unassigned tickets in
  the departments they are linked to; a manager sees the departments they manage; applied to lists,
  search, filters, detail by id, reports, dashboard counters, CSV export and notifications.

## Run it locally

Needs Node 22+, pnpm 9, PostgreSQL 16 and Redis 7.

```bash
pnpm install
cp apps/api/.env.example apps/api/.env     # point DATABASE_URL and REDIS_URL at your servers
pnpm --filter @nexadesk/shared build
pnpm --filter @nexadesk/api prisma:generate          # the client, before anything imports it
pnpm --filter @nexadesk/api exec prisma migrate deploy
pnpm --filter @nexadesk/api prisma:seed
pnpm dev                                   # api on :4000, web on :3000 (Vite proxies /api)
```

Two things this path needs that the compose file does itself:

- **Generate the Prisma client** (`prisma:generate`, above). `migrate deploy` builds the schema but
  does not generate the client, so the seed fails with `Module '"@prisma/client"' has no exported
  member 'PrismaClient'` if it is skipped.
- **Grant the runtime role** if the API does not connect as the database owner. Row-level security is
  what isolates tenants, and it only applies to a role that is not the owner and not `BYPASSRLS`.
  The minimum that supports ordinary use is normal table access minus the audit trails:

  ```sql
  GRANT USAGE ON SCHEMA public TO <app_role>;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO <app_role>;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO <app_role>;
  -- the audit trails are append-only: read and append, never edit or remove
  REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM <app_role>;
  REVOKE UPDATE, DELETE, TRUNCATE ON public.platform_audit_logs FROM <app_role>;
  REVOKE DELETE, TRUNCATE ON public.platform_settings FROM <app_role>;
  ```

  Run that once after `migrate deploy`, as the owner. Without the grant the API answers
  `permission denied for table permissions`. The compose path does the same through its init SQL.
  The role name does not matter: append-only is a trigger on the tables, so every role is refused, and
  the revokes above keep the privilege list honest rather than being what enforces it. Verified on a
  fresh database with a runtime role named `nexadesk_privcheck_app`: sign-in, customers, tickets with
  their messages and attachments, departments, roles, invitations, knowledge articles, settings,
  notifications, SLA policies, billing, conversations, dashboard, reports and CSV export all worked,
  while UPDATE, DELETE and TRUNCATE on the audit tables were refused by privilege and, with the
  privilege granted, by the trigger.

This path was verified end to end from a fresh clone on an empty database: install, generate,
migrate, grants, seed, build, API healthy with database and Redis up, web served, register, verify,
sign in, and RLS confirmed by querying as the non-owner role and getting zero rows without a tenant
context.

### Run it with Docker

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

The compose file is written and reviewed but **has not been run** in the environment the project was
built in, because no Docker daemon was available there. Treat it as unverified until someone runs it.

### Demo data for a review environment

`seed.ts` is production-safe: the permission catalogue and the five role templates, nothing else. A
separate command builds one organization with Arabic and English customers, departments and tickets
so every screen has real rows:

```bash
DEMO_PASSWORD='at least twelve characters' pnpm --filter @nexadesk/api prisma:seed:demo
```

It refuses to run without `DEMO_PASSWORD`, and it does nothing if the organization already exists.

## Tests

```bash
pnpm -r typecheck
pnpm -r test                               # shared, api unit, web unit (i18n parity, formatting)
pnpm --filter @nexadesk/api test:e2e       # needs its own database, see below
pnpm build
```

Real numbers from the last full run: **250 end-to-end tests in 42 suites** and **86 unit tests**,
all green. The e2e suite does not mock the database: every run registers real organizations and
writes real tickets, invoices and breach rows, so point it at a database of its own. Export
`DATABASE_URL`, `REDIS_URL` and `JWT_ACCESS_SECRET` for the test process (the API does not read a
`.env` file there), create an empty database, and let `prisma migrate deploy` build the schema first.

## How some of the rules are enforced

- **Email verification before sign-in.** `POST /auth/register` creates the organization and sends a
  confirmation link; it does not sign anybody in. The link is a single-use token stored only as a
  SHA-256 hash, valid 24 hours, and issuing a new one retires every earlier unused link.
- **Ticket lifecycle is a state machine.** `apps/api/src/modules/tickets/domain/ticket-state.machine.ts`
  and `docs/06-business-rules.md` §1.2 are the only source. A move that is not in the table is
  refused with `TICKET_INVALID_TRANSITION`; resolving needs a public reply; waiting on someone needs
  a reason; a stale `version` is refused with `TICKET_CONFLICT`. The ticket number comes from a
  per-organization counter row locked inside the creating transaction.
- **Internal notes never leave the team.** They are filtered on the server for any caller without
  `tickets.note.internal`, not hidden by the screen.
- **Platform sessions are separate.** A platform token is refused on any organization route and an
  organization token is refused on any platform route; the platform session row has no organization.
- **Errors have one shape:** `{ error: { code, message, details?, requestId } }`.

## What is not built yet

- Twelve permission keys in the catalogue belong to features that are not built: `settings.view`,
  `settings.manage`, `settings.security`, `tickets.export`, `tickets.bulk`, `tickets.filters.save`,
  `tickets.delete`, `customers.export`, `reports.view.own`, `files.upload`, `files.delete`,
  `users.activity.view`. The catalogue represents intent; the screens do not exist.
- No email has actually been sent from a Resend-verified domain. The queue, retries, delivery state
  and webhooks are implemented and tested without a real key, and the SPF/DKIM steps are written in
  `docs/13-email-delivery.md`.
- The Docker path is unverified, as above.
- Phase 8 (quality and security hardening) and phase 9 (deployment, CI/CD) from `docs/10-roadmap.md`
  are still open.

## Documentation

`docs/README.md` is the index. The documents are written in English, like the project's reports:

| Document | What it covers |
|---|---|
| `docs/02-architecture.md` | system shape, module boundaries, runtime topology |
| `docs/03-database.md` | every table, index, constraint and deletion rule |
| `docs/04-security.md` | the isolation model, sessions, threats and their tests |
| `docs/05-permissions.md` | the permission matrix and how it maps to routes |
| `docs/06-business-rules.md` | ticket lifecycle, SLA, billing rules |
| `docs/07-api.md` | the endpoint map |
| `docs/12-rls-coverage.md` | which tables carry row-level security, and the test that proves it |
| `docs/13-email-delivery.md` | Resend setup, retries, webhooks, SPF/DKIM |
