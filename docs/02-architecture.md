# 02 — System architecture

**Source:** PART 3, PART 8, PART 26, PART 29, PART 32, PART 34.
**Related documents:** security isolation in detail in `04-security.md`, table design in
`03-database.md`, API contracts in `07-api.md`.

---

## 1. The principles the architecture is built on

Five principles, and every decision in this document traces back to one of them. When there is a
disagreement about a detail, the principle decides.

1. **Boundaries before speed.** Every module has clear boundaries and a small public interface. A
   module never reaches inside another module except through its declared service, and querying one
   module's table from inside another module is forbidden.
2. **Isolation in the layer that cannot be skipped.** Checking the company is not something every
   developer has to remember; it is enforced at the repository and Prisma client level, and the
   service cannot read another company's row even if it tries.
3. **Business logic in one place.** Every business rule (SLA calculation, plan limits, state
   transitions) has exactly one file in the backend. The interface displays; it does not decide.
4. **Every important operation leaves a trace.** A state change, an assignment, a permission, a
   subscription: all of them pass through one point that writes the audit entry, the notification
   and the socket event. Not every developer writing the three by hand.
5. **External dependencies behind interfaces.** Email, storage, payments, scanning: each is a
   provider behind an interface. Local development works with no paid account, and switching to a
   real service changes the implementation, not the code.

---

## 2. System context

```mermaid
graph TB
    subgraph Actors["Users"]
        SA["Platform Super Admin"]
        OW["Owner / Admin / Manager"]
        AG["Support Agent"]
        CU["Customer (Portal)"]
        GU["Visitor (public site)"]
    end

    subgraph FE["apps/web — React + Vite"]
        PUB["Public site<br/>Landing / Pricing / Legal"]
        APP["Company application<br/>/app"]
        PORTAL["Customer portal<br/>/portal"]
        PLAT["Platform administration<br/>/admin-platform"]
    end

    subgraph BE["apps/api — NestJS"]
        REST["REST /api/v1"]
        WS["Socket.IO Gateway"]
        JOBS["Queue Workers"]
    end

    DB[("PostgreSQL 16<br/>44+ tables")]
    RD[("Redis<br/>Cache + Queues + PubSub")]
    S3[("S3-compatible storage<br/>or local disk")]
    MAIL["SMTP provider"]
    PAY["Payment provider<br/>(simulated for now)"]

    SA --> PLAT
    OW --> APP
    AG --> APP
    CU --> PORTAL
    GU --> PUB

    PUB --> REST
    APP --> REST
    PORTAL --> REST
    PLAT --> REST
    APP <--> WS
    PORTAL <--> WS

    REST --> DB
    REST --> RD
    JOBS --> DB
    JOBS --> RD
    JOBS --> MAIL
    REST --> S3
    WS --> RD
    REST -.webhook.-> PAY
```

**Reading it:** every read and write goes through the API. The interface knows nothing about the
database or Redis. Socket.IO passes through the same authentication and permission layer; it is not
a back door.

---

## 3. Deployment

```mermaid
graph LR
    subgraph Host["Docker Compose (development and deployment)"]
        WEB["web<br/>nginx + Vite build<br/>:3000"]
        API["api<br/>node dist/main.js<br/>:4000"]
        WK["worker<br/>same image as api<br/>queue command"]
        PG[("postgres:16<br/>:5432<br/>volume")]
        RDS[("redis:7<br/>:6379")]
        MIG["migrate<br/>one-shot job<br/>prisma migrate deploy"]
    end
    WEB --> API
    API --> PG
    API --> RDS
    WK --> PG
    WK --> RDS
    MIG --> PG
```

**A core decision:** the API and the worker are the same image and the same code; only the start
command differs. The reason: business logic is one thing, and two copies drift apart. The worker runs
the same modules without HTTP.

**Migrations run as a separate service (`migrate`)**, not as part of starting the API. PART 32 is
explicit: migrations must not run while several replicas start at the same time. In Compose they run
once before `api`; in production they are a CI step before deployment.

---

## 4. Repository layout (monorepo)

```
nexadesk/
  apps/
    web/            React + TypeScript + Vite
    api/            NestJS + Prisma
  packages/
    shared/         types, DTOs and API contracts shared by both (one source of truth)
    config/         shared TypeScript / ESLint / Tailwind configuration
  docs/             project documentation
  docker/           Dockerfiles, compose files and configuration
  .github/          workflows
  docker-compose.yml
  package.json      workspaces
```

**Why `packages/shared`?** So the ticket type, its states and its rules are written once, and the
interface takes the same type the API returns. Any difference between the two becomes a compile
error instead of a runtime error. That prevents the most common problem in React + Node projects:
the interface understanding the shape of the data wrongly.

**Why `packages/config`?** One lint and TypeScript configuration for the whole repository, so no
file escapes the rules.

---

## 5. Backend module map

Each row is a NestJS module. The "depends on" column is the allowed call boundary; any dependency
outside this table is an architectural breach and is rejected in review.

| Module | Responsibility | Depends on | Notes |
|--------|----------------|------------|-------|
| `auth` | sign-up, sign-in, refresh, email verification, password reset, sessions | users, organizations, memberships, mail | writes `user_sessions` |
| `users` | user management and profile | roles, memberships | |
| `organizations` | the company, its settings, members, invitations | memberships, roles, subscriptions | |
| `memberships` | membership and role inside the company | roles | the heart the tenant guard sits on |
| `roles` | default and custom roles | permissions | |
| `permissions` | the permission catalogue and checks | — | |
| `departments` | departments and their members | memberships | |
| `customers` | customers and their notes | files, audit | |
| `tickets` | tickets, states, assignment, messages, notes, attachments, activity | customers, departments, sla, files, notifications, audit | the largest module |
| `conversations` | conversations, participants, messages | files, notifications | |
| `messages` | the logic of a single message (create, idempotency, read) | conversations, tickets | shared by both |
| `attachments` | linking files to entities | files | |
| `sla` | policies, business hours, holidays, calculation, breaches | tickets | an independent, testable calculator |
| `knowledge-base` | articles, categories, translations, feedback | files, search | |
| `notifications` | creation, preferences, delivery | mail, jobs | |
| `analytics` | KPIs, reports, export | tickets, sla, csat | read only |
| `subscriptions` | plans, subscription, limits, usage | organizations, billing | |
| `billing` | invoices, payments, simulation, webhooks | subscriptions, jobs | |
| `audit-logs` | writing and reading the log | — | write only for others |
| `search` | permission-aware global search | every module (read) | |
| `files` | upload, storage, signed links, scanning | storage provider | |
| `platform-admin` | managing companies, plans and platform settings | organizations, subscriptions | isolated |
| `mail` | the mail provider plus bilingual templates | — | provider |
| `jobs` | queue, processor and scheduler definitions | every module | worker |
| `gateways` | Socket.IO: authentication, rooms, events | auth, conversations, notifications | |

**Boundary rule:** `analytics` and `search` read other modules' tables, and that is allowed by
exception because they are read-only. Any other module reading a table that is not its own is a
breach.

---

## 6. Request lifecycle and layers

```mermaid
sequenceDiagram
    participant C as Client
    participant MW as Middleware (request id, helmet, cors, body limit)
    participant G1 as JwtAuthGuard
    participant G2 as TenantGuard
    participant G3 as PermissionGuard
    participant P as ValidationPipe (Zod DTO)
    participant CT as Controller
    participant S as Service
    participant R as Repository
    participant PX as Prisma (tenant extension)
    participant DB as PostgreSQL

    C->>MW: POST /api/v1/tickets/:id/assign
    MW->>G1: valid token?
    G1->>G2: claims: sub, org, role
    G2->>G3: active membership and matching company
    G3->>P: tickets.assign present?
    P->>CT: validated DTO
    CT->>S: assignTicket(id, dto, ctx)
    S->>R: transaction
    R->>PX: update where id AND organization_id
    PX->>DB: SQL with organization_id enforced
    DB-->>S: result
    S->>S: audit + notification + socket event
    S-->>C: 200 + ticket
```

### 6.1 Layer rules

| Layer | Allowed | Forbidden |
|-------|---------|-----------|
| **Controller** | receiving the request, reading the context, calling one service, returning a DTO | any business logic, any query, any manual permission check |
| **Service** | business logic, coordination between modules, starting transactions, emitting events | direct access to Prisma or SQL |
| **Repository** | queries, includes, pagination, indexes | any business rule, any permission check |
| **Prisma extension** | injecting `organization_id`, refusing a query with no company, soft delete | business logic |
| **Guard** | authentication, membership, permission | reading and returning data |
| **Interceptor** | audit, response shape, timing, request id | changing the result of the operation |
| **Filter** | turning errors into one shape | swallowing errors |

### 6.2 The "one place" rule

| Rule | Its only home | Forbidden to repeat it in |
|------|---------------|---------------------------|
| Ticket state transitions | `tickets/domain/ticket-state.machine.ts` | the interface, the controller, the repository |
| SLA calculation | `sla/domain/sla-calculator.ts` | reports, the interface, the jobs |
| Plan limits | `subscriptions/domain/plan-limits.ts` | the interface, scattered guards |
| Permission catalogue | `permissions/permission-catalog.ts` | the interface, the database as free text |
| Notification rules | `notifications/domain/notification-rules.ts` | the various services |

The interface takes the same rules from `packages/shared` for display (showing or hiding a button),
but the final judgement is in the backend. That is not duplicated logic; it is a display of one rule
defined once.

---

## 7. Tenant isolation — the enforcement layers

The security detail and the proof of isolation are in `04-security.md`. This is where isolation is
enforced technically.

| Layer | What it does | If it fails |
|-------|--------------|-------------|
| 1. Claims | the token carries `sub`, `org` and `role`, and `org` comes from the user's own choice only after verification | — |
| 2. TenantGuard | checks that the membership is active in the requested company and puts a `TenantContext` on the request | 403 |
| 3. Prisma extension | injects `organization_id` into every `where` and `create` on every table that has the column, and refuses the query when the context is empty | an exception stops the request |
| 4. Repository | every query also writes `organization_id` explicitly (belt and braces) | code review |
| 5. RLS in PostgreSQL | a table-level policy refuses another company's rows even if a query was written wrongly | zero rows |
| 6. Tests | deliberate access attempts with another company's ids on every entity | CI fails |

**The decision:** layers 1 to 4 are mandatory in every phase. Layer 5 (RLS) is applied to the
sensitive tables (tickets, ticket_messages, customers, conversations, conversation_messages,
stored_files, audit_logs) because a leak there is the most expensive, and the connection pooling
handling is documented. The detail and the alternative are in `11-decisions-needed.md` (decision
D-03).

---

## 8. Redis and queues

### 8.1 Redis uses

| Use | Key | TTL | Invalidation |
|-----|-----|-----|--------------|
| Permission cache | `perm:{org}:{userId}:{version}` | 15 minutes | `version` increments on any role or permission change |
| Company settings cache | `org:settings:{orgId}` | 30 minutes | a write to the settings |
| Plan limits and usage cache | `plan:{orgId}` | 5 minutes | on creating or deleting a counted entity |
| Rate limiting | `rl:{scope}:{key}` | the window | automatic |
| Unread counter | `unread:{orgId}:{userId}` | — | on read |
| Pub/Sub for Socket.IO | Socket.IO channels | — | — |
| Transient state (typing, online) | `presence:{orgId}:{userId}` | 60 seconds | — |

**Cache rule:** no cache without a TTL and without `organizationId` in the key. Any key without a
company is broken isolation.

### 8.2 Queues

| Queue | Job | Attempts | Backoff | What happens on final failure |
|-------|-----|----------|---------|-------------------------------|
| `mail` | send an email (verification, invitation, notification) | 5 | exponential 1m → 16m | dead letter plus an in-app notice to the administrator |
| `notifications` | create in-app notifications for a set of recipients | 3 | exponential | dead letter plus logging |
| `sla-scan` | periodic scan of tickets near a breach | 1 | — | rescheduled |
| `sla-breach` | record a breach | 3 | fixed 30s | dead letter plus an alert |
| `reports-export` | generate CSV/XLSX/PDF | 2 | linear | dead letter plus a failed state in `report_exports` |
| `subscription-lifecycle` | trial end, past due, expiry | 3 | exponential | dead letter plus a notice to the company owner |
| `files-scan` | file scan (integration point) | 3 | exponential | the file stays `pending_scan` and cannot be downloaded |
| `search-index` | update the search index | 3 | exponential | nightly rebuild |

**Operational decisions:**
- Every job takes a stable `jobId` derived from the entity and the event, so a resend does not repeat
  the work (idempotent by design).
- Every job carries `organizationId` in its data, and the worker puts it into the `TenantContext`
  before running. A job without a company is refused.
- The dead letter queue is not silent storage: it has a page in the platform administration area
  (later) and an entry in the audit log.

### 8.3 Scheduling

`sla-scan` every minute (a 15-minute window per policy), `subscription-lifecycle` daily,
`search-index` rebuild weekly. Scheduling uses BullMQ repeatable jobs rather than `setInterval`, so it
behaves correctly with more than one replica.

---

## 9. Socket.IO

| Item | Design |
|------|--------|
| Authentication | the same access token through `handshake.auth`, verified in `handleConnection` before any room |
| Rooms | `org:{orgId}` for broadcast, `conv:{conversationId}` for a conversation, `user:{userId}` for notifications |
| Isolation | joining a room verifies membership and company from the database, not from the room name |
| Sending | `message:send` returns an acknowledgement after the message is stored in the database — no "done" before the write |
| Duplication | `clientMessageId` is mandatory, and a unique index on `(conversation_id, client_message_id)` prevents duplicates |
| Reconnection | the client sends `lastEventId` per conversation and the server returns the difference |
| Scaling | `@socket.io/redis-adapter` so more than one API replica works together |
| Presence | typing and online state in Redis with a TTL, not in memory |
| Entitlement | every socket event passes the same permission check the REST route passes |

**Forbidden:** relying on a room as a protection mechanism (TEN, COM-16). A room is a performance
optimisation; protection comes from verification.

---

## 10. Storage and files

One `StorageProvider` interface with two implementations:

| Implementation | When | Detail |
|----------------|------|--------|
| `LocalDiskStorage` | development and on your machine | the `var/uploads` folder, links signed locally with HMAC and an expiry |
| `S3Storage` | production | S3, R2 or MinIO, presigned links |

**File lifecycle:** `pending` (uploaded) → `pending_scan` (when scanning is enabled) → `available` →
`deleted`. Download is allowed only in `available`, and the caller must be in the same company and
hold a permission on the related entity.

---

## 11. Languages and direction

- **Translation:** i18next with 14 namespaces per language, and a missing key in development is a
  visible error rather than a silent English string.
- **Direction:** `dir` on `<html>` changes with the language, and every spacing and border uses
  logical properties. There is no separate RTL stylesheet — the same files work in both directions.
- **Numbers and dates:** `Intl` for consistent formatting, storage always in UTC, display in the
  user's time zone.
- **Bilingual content:** articles are translated through the `article_translations` table, and each
  language has its own publication state.
- **Full detail:** `08-design-system.md` (section 7).

---

## 12. Cross-cutting concerns

| Item | Decision |
|------|----------|
| **Configuration** | `@nestjs/config` plus a Zod schema validating environment variables at boot. A missing variable means the application does not start |
| **Logging** | `pino` with JSON, carrying `requestId`, `orgId` and `userId`, with sensitive fields removed automatically |
| **Error shape** | one shape, `{ error: { code, message, details?, requestId } }`, with the message translated on the client by `code` |
| **Pagination** | `?page=1&pageSize=20` with `{ data, meta: { page, pageSize, total, totalPages } }`, capped at 100 |
| **Idempotency** | an `Idempotency-Key` header on money routes and sensitive create routes, stored in Redis for 24 hours |
| **Audit** | an interceptor plus an explicit call in services for important events, written inside the same transaction |
| **Health** | `/health` (full), `/health/live` and `/health/ready` (database and Redis) |
| **General security** | Helmet, CORS with an origin list, a request size limit, a general rate limit plus one specific to sign-in |
| **Versioning** | `/api/v1` is fixed, and any breaking change becomes `v2` rather than a silent edit |
| **Time** | every database date is `timestamptz`, and every business calculation takes an explicit `timezone` |

---

## 13. Docker — the default path from day one

**The decision:** development and deployment run on Docker Compose. That path is the default, and any
other path (running directly on Windows) is a documented emergency alternative, not the basis. The
reason is that the system needs PostgreSQL and Redis, and those do not behave the same way on Windows
(Redis has no official Windows build; the alternatives are Memurai or WSL2).

### 13.1 Services in `docker-compose.yml`

| Service | Image | Port | Healthcheck | Notes |
|---------|-------|------|-------------|-------|
| `postgres` | `postgres:16-alpine` | 5432 | `pg_isready` every 5s | persistent `pgdata` volume, `POSTGRES_DB=nexadesk` |
| `redis` | `redis:7-alpine` | 6379 | `redis-cli ping` | `--appendonly yes` for durability |
| `migrate` | built from `api` | — | — | `prisma migrate deploy` then exits. `depends_on: postgres (healthy)` |
| `seed` | built from `api` | — | — | runs on demand with `--profile seed`, not automatically |
| `api` | built from `api` | 4000 | `GET /health/ready` | `depends_on: migrate (completed)` and `redis (healthy)` |
| `worker` | built from `api` (same image) | — | — | `node dist/worker.js`, same environment |
| `web` | built from `web` (nginx) | 3000 | `GET /` | proxies `/api` and `/socket.io` |
| `mailhog` | `axllent/mailpit` | 8025 | — | `dev` profile only: catches mail instead of sending it |

**Rule:** `docker compose up --build` brings up a complete working environment on
`http://localhost:3000` with no extra manual step (PART 32). Only the first run needs
`--profile seed` to load demo data.

**The versions written in this document (Postgres 16, Redis 7, Node 22, Nginx 1.27) are indicative.**
They are pinned in Phase 1 to the latest compatible stable release at the time and recorded in the
project files (STK-12).

### 13.2 The API Dockerfile (ready to copy)

```dockerfile
# ---- deps ----
FROM node:22-alpine AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
COPY packages/config/package.json packages/config/
RUN pnpm install --frozen-lockfile

# ---- build ----
FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm --filter @nexadesk/shared build \
 && pnpm --filter @nexadesk/api exec prisma generate \
 && pnpm --filter @nexadesk/api build

# ---- runtime ----
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/apps/api/dist ./dist
COPY --from=build --chown=app:app /app/apps/api/prisma ./prisma
COPY --from=build --chown=app:app /app/packages/shared/dist ./packages/shared/dist
USER app
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
```

Design points: a multi-stage build (the final image carries no build tools), a non-root user,
`prisma generate` at build time rather than run time, a real healthcheck, and no secrets in the
image.

### 13.3 The web Dockerfile (design)

Two stages: `build` on `node:22-alpine` running `pnpm --filter web build`, and `runtime` on
`nginx:1.27-alpine` taking `dist` plus `nginx.conf`. The `nginx.conf` contains: routing every SPA
path to `index.html`, a proxy for `/api` and `/socket.io` (with `Upgrade` headers for WebSocket),
gzip and brotli compression, and security headers (CSP, HSTS in production).

### 13.4 Environment variables (the binding list)

| Variable | Example | Required | Note |
|----------|---------|----------|------|
| `NODE_ENV` | `development` | yes | |
| `DATABASE_URL` | `postgresql://nexadesk:pass@postgres:5432/nexadesk` | yes | |
| `REDIS_URL` | `redis://redis:6379` | yes | |
| `JWT_ACCESS_SECRET` | — | yes | at least 32 bytes, never in the repository |
| `JWT_REFRESH_SECRET` | — | yes | separate from the access secret |
| `ACCESS_TOKEN_TTL` | `15m` | yes | |
| `REFRESH_TOKEN_TTL` | `7d` | yes | |
| `COOKIE_DOMAIN` / `COOKIE_SECURE` | — | yes | `secure=true` in production |
| `CORS_ORIGINS` | `http://localhost:3000` | yes | an explicit list |
| `STORAGE_DRIVER` | `local` \| `s3` | yes | |
| `STORAGE_LOCAL_PATH` | `/app/var/uploads` | conditional | |
| `S3_*` | endpoint/bucket/key/secret | conditional | when `s3` |
| `MAIL_DRIVER` | `smtp` \| `log` | yes | |
| `SMTP_*` | host/port/user/pass/from | conditional | |
| `PAYMENTS_DRIVER` | `simulated` | yes | first version |
| `APP_URL` | `http://localhost:3000` | yes | for links inside email |
| `DEFAULT_LOCALE` | `ar` | yes | |
| `LOG_LEVEL` | `info` | yes | |
| `RATE_LIMIT_*` | — | no | documented defaults |

`apps/api/.env.example` is the literal reference, and a missing variable is a clear startup failure.

### 13.5 CI (PART 32)

```yaml
# design for .github/workflows/ci.yml
jobs:
  quality:
    - pnpm install --frozen-lockfile
    - pnpm typecheck
    - pnpm lint
  unit:
    - pnpm test -- --coverage
  integration:
    services: [postgres:16, redis:7]     # CI services
    - pnpm test:e2e:api
  build:
    - pnpm --filter web build
    - pnpm --filter api build
    - docker build (no push) to prove the images build
```

A failure in any step fails the workflow. There is no `continue-on-error` on type checking or tests.

---

## 14. Architecture decisions (ADRs)

Each decision: the context, the alternatives, the decision, and the consequence. The decisions that
needed approval are also collected in `11-decisions-needed.md`.

| # | Decision | Rejected alternatives | Reason | Trade-off |
|---|----------|----------------------|--------|-----------|
| ADR-01 | an `organization_id` column on every table, plus a Prisma extension, plus RLS on the sensitive tables | one database per company; one schema per company | one database is simpler, cheaper and faster to develop, and RLS adds a defence layer | strict discipline in every new query; isolation tests are mandatory |
| ADR-02 | REST plus OpenAPI instead of GraphQL | GraphQL | PART 27 specifies REST, Swagger is required, and the team is smaller than the complexity | more routes, but a clear contract and automatic documentation |
| ADR-03 | JWT in an HttpOnly cookie with refresh rotation and a CSRF token | LocalStorage | PART 7 forbids LocalStorage explicitly | CSRF and CORS must be configured carefully, and there is no simple public API for mobile |
| ADR-04 | Prisma ORM with SQL for reports | a raw query builder | Prisma gives types, injection safety and development speed | complex report queries use `$queryRaw` with `Prisma.sql` |
| ADR-05 | monorepo with `packages/shared` | two separate repositories | one contract for types between the interface and the API | a slightly longer build and internal version management |
| ADR-06 | the API and the worker are the same image | two different images | one logic, simpler deployment | the worker takes the same memory |
| ADR-07 | soft delete and archiving for tickets, customers and users | physical delete | PART 25 forbids losing related records | every query must exclude deleted rows; partial indexes |
| ADR-08 | a storage provider behind one interface (local/s3) | S3 only | development without a paid account | two paths must be tested |
| ADR-09 | a mail provider behind one interface (log/smtp) | SMTP only | development without a provider | mail is not "real" locally, and that is documented |
| ADR-10 | BullMQ for scheduled work instead of `@nestjs/schedule` | an internal cron | PART 16 and P29 require background processing and retries | a runtime dependency on Redis |
| ADR-11 | SLA calculation as a pure function | calculation inside the service | testable on its own with no database | every input (policy, calendar, holidays, events) must be passed explicitly |
| ADR-12 | every important event passes through one internal event bus | scattered direct calls | audit, notification and socket in one place | a little extra complexity, a large gain in consistency |

---

## 15. Outside the architecture, honestly

- **No microservices.** The product is one deployment unit (a modular monolith). Splitting into
  services at this size buys network and data complexity with nothing in return.
- **No event sourcing.** The audit log records what happened, but the real state is in the tables.
- **No multi-region and no sharding.** A single-company design is enough for the expected usage.
- **No native mobile.** The responsive web application is the application.
- **No real payment integration in the first version.** An interface, a simulation and a webhook
  contract.

If any of these becomes required, that is a new architecture review, not a small addition.
