# Phase 1 report: project foundation

**Repository:** https://github.com/omarahmed7x/nexadesk — private at the time of this report (it is public now), branch `main`, 15 commits.
**Date:** 9 December 2026.

---

## 1. Overview

Phase 1 laid the foundation every later phase stands on, rather than building product screens. The goal
was: one organized monorepo, a running API with health checks and monitoring, a database holding user
and organization identity, and a frontend carrying the full shell with Arabic and English, RTL and LTR,
light and dark mode, all wrapped in Docker.

**What was verified:** every item above was built and actually run, except the Docker path itself. The
API ran and answered health checks with real values, a migration and a seed were actually applied to
the database, and the frontend was built and screenshotted in the four states (Arabic/English ×
light/dark) plus mobile.

**What was not verified:** `docker compose up` was never run here, because this environment has no
Docker daemon. The components themselves (PostgreSQL, Redis, the API and the frontend) were started
directly and worked, but the first Compose run on your machine is the final proof of that path.

---

## 2. The repository structure

| Path | What is in it |
|---|---|
| `apps/api` | a NestJS 11 backend with Prisma 6 |
| `apps/api/prisma` | the schema, the initial migration and the seed script |
| `apps/api/src/config` | environment variable validation with zod before start-up |
| `apps/api/src/database` | the Prisma provider and the Redis provider with a timed connection check |
| `apps/api/src/health` | the three health check endpoints |
| `apps/api/src/common` | the unified error shape and the request-id middleware |
| `apps/api/test` | integration (e2e) tests |
| `apps/web` | a React 19 frontend with Vite 7 and Tailwind 4 |
| `apps/web/src/app` | the router and the state providers (query client) |
| `apps/web/src/components/ui` | 8 files holding 11 reusable base components |
| `apps/web/src/features` | one folder per product area: dashboard, tickets, customers, settings |
| `apps/web/src/i18n` | 14 translation namespaces, Arabic and English |
| `apps/web/src/layouts` | the sidebar, the top bar, the breadcrumbs and the overall shell |
| `apps/web/src/stores` | the interface preferences store (theme, language, time zone, sidebar) |
| `apps/web/src/styles` | the design tokens and the base layer |
| `packages/shared` | languages, themes, domain types and the permission catalogue, shared by both sides |
| `packages/config` | the Tailwind configuration built on the design tokens |
| `docker` | the two Dockerfiles and the nginx configuration file |
| `docker-compose.yml` | the six-service bundle |
| `docs` | the phase 0 documents (13 files, the README among them) |
| `README.md` | how to run it both ways, and the conventions |

---

## 3. The backend (API)

**The endpoints implemented:**

| Route | What it does |
|---|---|
| `GET /api/v1/health` | a full report: every dependency with its state and its time in milliseconds |
| `GET /api/v1/health/live` | the process itself is running, without touching any dependency |
| `GET /api/v1/health/ready` | readiness: the database and Redis, returning 503 if either is down |
| `GET /api/docs` | the Swagger documentation, available outside production only |

**Environment variable validation:** every setting is validated with zod at start-up (environment, port,
database URL, Redis URL, CORS origins, log level, default language, token lifetimes, health check
timeout). A missing or wrong value stops start-up instead of running on silent defaults.

**The unified error shape:** every error comes back in the same shape
`{ error: { code, message, details?, requestId } }`, with fixed codes: `VALIDATION_FAILED`,
`AUTH_REQUIRED`, `PERMISSION_DENIED`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`, `INTERNAL_ERROR`.
500 errors are logged in full, and the message returned to the user is generic.

**The request id:** a middleware gives every request an id (it respects an incoming `x-request-id` when
it is 64 characters or fewer, otherwise it generates a UUID), and it appears in the header, in the error
shape and in the log. It moved from an interceptor to a middleware because requests that match no route
(404) do not pass through interceptors, so the id came out empty.

**The database provider:** it starts without falling over when the database is unavailable, and gives a
`ping` with a fixed timeout, so the state is read per request rather than at start-up.

**The Redis provider:** an ioredis connection with a `ping` and a fixed timeout.

**Real results from the run:** `GET /api/v1/health` returned 200 with `status: ok`, `database: up` in
12 ms and `redis: up` in 17 ms. When Redis was stopped it returned 503 and named Redis as the
dependency that was down, with the reason `Connection is closed.`, meaning the check measures reality
rather than assuming it.

**The security baseline:** helmet, cookie reading, CORS from the environment with an explicit origin
list, the global `/api/v1` prefix, pino logging with tokens, cookies and passwords redacted, and a clean
shutdown on stop.

---

## 4. The database

**The migration id:** `20261209124420_init` (created and applied to a real PostgreSQL).

| Table (model) | What it represents |
|---|---|
| `PlatformSettings` | the platform-wide settings, one row only (a singleton): default language, default theme, maintenance mode |
| `Organization` | the organization (the tenant): name, slug, state, owner, suspension data and soft delete |
| `User` | the user: email, hashed password, name, state, language, theme and time zone preferences, the failed-attempt counter and the lock |
| `Role` | the role: either a system template (`organization_id = NULL`) or an organization's own role, with the "system" and "editable" flags |
| `Permission` | the permission: a unique key split into a resource and an action |
| `RolePermission` | the role-to-permission link, with a composite key (role + permission) |
| `Membership` | a user's membership in an organization with a given role, the membership state and who invited them |
| `UserSession` | the sign-in session: the refresh token hash, the token family, the device, the IP address, the expiry and the revocation |

**The closed types (enums):** `OrganizationStatus`, `UserStatus`, `MembershipStatus`.

**Indexes and constraints:** 18 unique constraints and indexes in the migration, among them the
uniqueness of `users.email`, the uniqueness of `(organization_id, user_id)` on membership, the
uniqueness of `(organization_id, key)` on roles, and an index on `(user_id, revoked_at)` on sessions.

**What the seed does:**

| Item | Count |
|---|---|
| platform settings (one row) | 1 |
| permissions in the catalogue | 66 |
| role templates | 4 |
| owner permissions | 66 |
| admin permissions | 64 |
| manager permissions | 44 |
| agent permissions | 25 |

The seed creates no users, no tickets and no demo data, because of the rule that "there is no fake data
in place of real functionality". What it creates is the permissions, the role templates and the platform
settings only.

**An honesty note:** a comment inside the seed script says there is a partial unique index on the system
roles, and the reality is that uniqueness exists on `(organization_id, key)` only, and PostgreSQL treats
every NULL as different, so a system template with the same key could in theory be duplicated. The
script avoids that with a `findFirst` before creating, but the comment needs correcting and an explicit
constraint in the next phase.

---

## 5. The frontend

**The overall shell:** a sidebar 264 pixels wide that shrinks to 72, turning into a slide-over drawer on
mobile. A top bar 60 pixels high holding: instant search over the navigation sections, the organization
switcher, notifications, the theme switcher (light/dark/system), the language switcher and the user menu.
Under it sit the breadcrumbs and a banner saying this is a foundation build. Every spacing and border
uses logical properties (`inline-start`), so RTL is not CSS-mirrored, it is a native direction.

**The routes that exist:** `/` for the dashboard, `/tickets`, `/customers`, `/settings`, and `/users`,
`/departments`, `/conversations`, `/knowledge-base`, `/reports`, `/billing` as screens that say plainly
they come in a later phase, and any other route returns a designed 404.

**The base components (8 files, 11 components):** Button, Card (with a header and a body), Badge, Avatar,
Dropdown (with items and submenus), EmptyState, StatusDot, Logo, and the brand mark icon.

**The translation namespaces (14):** common, auth, dashboard, tickets, customers, users, departments,
conversations, knowledgeBase, notifications, reports, billing, settings, validation. Each namespace has
exactly the same keys in Arabic and English, and a test fails if any key differs or becomes empty.

**Local storage:** a single store `nexadesk.ui` holding the theme, the language, the sidebar state and
the time zone, persisted to disk so it comes back as it was after a reload. The theme is decided before
the first paint of the page by a small script in `index.html`, so there is no light flash when a dark
theme loads.

**The design token groups:** brand colours (8), neutral (10), semantic (4 colours plus 4 light
backgrounds), surfaces and text (9), radii (6), shadows (5), shell dimensions (3), the type scale (10).
No raw colour inside any component; everything points at a semantic token, and dark mode changes from one
place. The fonts (IBM Plex Sans Arabic and Inter) are loaded locally as woff2 with `font-display: swap`,
not from an external network.

**Deliberate Arabic details:** a taller line height for Arabic, negative letter spacing and uppercase
blocked on Arabic, and western digits (123) in the Arabic interface for legibility.

---

## 6. Docker

| Service | What it does |
|---|---|
| `postgres` | PostgreSQL 16 with a readiness check and a persistent volume |
| `redis` | Redis 7 with a response check and a persistent volume |
| `migrate` | a one-shot service that applies the migrations and exits, and the API waits for it to finish successfully |
| `api` | the production image, running as a non-root user, with an internal health check |
| `web` | nginx serving the frontend build and forwarding `/api` and `/socket.io` to the API, with security headers |
| `mailpit` | a development-only mailbox, under the `dev` profile |

**Plainly:** `docker compose up` was never run once, because this environment has no Docker daemon. What
was done: confirmed that the compose file parses correctly and defines the six services, and ran the same
components by hand (a real PostgreSQL 19.0, a real Redis 8.12.2, the built API and the built frontend)
and they worked. Building the Docker images themselves was not tried either. The first run on your
machine is the final proof, and any error it shows gets fixed in the same phase before we call it closed.

The manual path is written in the `README` as a contingency only, as you asked.

---

## 7. Tests and verification

| Suite | Count | What it covers |
|---|---|---|
| `packages/shared` | 4 | choosing the language in the right order with a fallback to Arabic, and the light/dark decision |
| `apps/api` (unit) | 3 | the health controller: 200 when everything runs, 503 when a dependency is down, and naming the one that is down |
| `apps/api` (e2e) | 3 | `/health/live`, `/health/ready` with the check names, and a 404 in the unified error shape with a request id |
| `apps/web` | 9 | the translation keys matching between Arabic and English, empty strings blocked, number and date formatting, direction switching, and the dark theme applying |
| **Total** | **19** | all passing |

**Type check:** `pnpm -r typecheck` is clean in all three packages (`shared`, `api`, `web`).

**The build:** `nest build` succeeded. `vite build` succeeded and produced a JavaScript bundle of 475.32
kilobytes (151.34 compressed) and a CSS file of 48.55 kilobytes (16.65 compressed).

**Things the tests and the visual check found, and that were fixed:**
1. The request id came out empty on a 404, because interceptors do not run on a route that does not
   exist. It moved to a middleware.
2. The frontend treated any non-200 response from the health check as "could not reach", even though a
   503 comes with a full report. Fixed, so it now separates "degraded" from "unavailable".
3. The translation namespaces showed as raw keys on the page because some screens read from the default
   namespace. Fixed in every screen.
4. The `jest.config.js` file failed in the frontend package because of `type: module`. It became `.cjs`.

---

## 8. What was deliberately not done

| Item | Why |
|---|---|
| sign-in and sessions | phase 2. It needs token and cookie decisions, and this is the phase for them |
| the users, roles and departments screens | phase 2, and they need their API first |
| tickets and customers on real data | phase 3. And no demo data instead of them |
| conversations | phase 4 |
| notifications, queues and the worker service | phase 5. The worker service was left out of the compose file rather than adding an empty container that does nothing |
| the knowledge base | phase 6 |
| reports | phase 8 |
| subscriptions and invoices | phase 9 |
| row level security policies on the seven approved tables | already approved, but implementing and testing them is tied to the phase 3 tables, since most of them do not exist yet |
| the continuous integration pipeline (CI) | outside the phase scope, and the tests are ready to connect |
| a full test matrix (complete coverage) | phase 1 covered the foundation only |

---

## 9. What comes next in Phase 2

1. Sign-in and sign-out, token refresh with safe rotation, session management and revocation.
2. Password reset and user invitations.
3. Permission guards at the level of every route, and binding every request to its organization.
4. The users, roles and departments screens with their API.
5. RLS policies on the seven approved tables, and testing them.
6. Enabling permission checks in the frontend (showing and hiding elements according to the role).

All of that comes after your review of phase 1, not before it.
