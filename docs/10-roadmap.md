# 10 — The delivery plan

**Source:** PART 35 (the phases), PART 36 (definition of done), PART 37 (execution rules), PART 34 (project structure).
**Related:** the proposed scope for the first version in `11-decisions-needed.md`.

---

## 1. The rules of the plan

1. **Every phase is a complete vertical slice** — database + API + interface + test. A "screens only" or "backend only" phase is forbidden.
2. **Every phase ends with something that actually works** and can be seen, not code sitting in a folder.
3. **Skipping a phase is forbidden** (PROC-18). Each phase assumes the one before it is ready.
4. **Every phase has a report** in the format PART 37 requires (what was built, files, database changes, APIs, tests, problems, what remains).
5. **Estimates are in "working days for one capable developer"** — not optimistic hours. The realistic number is in section 6.

---

## 2. The phase table

| Phase | Goal | Estimate (working days) | Cumulative |
|-------|------|-------------------------|------------|
| 0 | analysis and design (what you are reading) | 3 | 3 |
| 1 | the foundation: monorepo, Docker, design, i18n, structure | 9 | 12 |
| 2 | identity and multi-tenancy: auth, users, roles, permissions, isolation | 17 | 29 |
| 3 | core support: customers, departments, tickets in full | 22 | 51 |
| 4 | connection: Socket.IO, conversations, notifications | 13 | 64 |
| 5 | advanced logic: SLA, working hours, knowledge base, CSAT | 14 | 78 |
| 6 | analytics: dashboard, reports, export | 11 | 89 |
| 7 | business management: subscriptions, billing, platform, settings, audit | 15 | 104 |
| 8 | quality and security: tests and reviews | 18 | 122 |
| 9 | production readiness: Docker, CI/CD, deployment, documentation | 7 | 129 |

**Total: about 129 working days** (the realistic range is 115 to 145 depending on surprises). The breakdown is in section 6.

---

## 3. The phases in detail

### Phase 1 — the foundation (9 days)

| Item | Detail |
|------|--------|
| **Output** | a repository that comes up with `docker compose up --build`: a frontend with the application shell in two languages, two directions and two themes, an API with `/health`, and a connected database |
| **Files and modules** | `apps/web` (Vite, Tailwind, shadcn, i18n, router, layouts), `apps/api` (Nest bootstrap, config, Prisma, health), `packages/shared` (base types), `packages/config`, `docker/*`, `docker-compose.yml`, `.env.example`, `.github/workflows/ci.yml` |
| **Depends on** | nothing |
| **Exit criterion** | fake sign-in? **No** — instead: a public page, an empty application shell, a working language and theme switcher, `/health/ready` returning the database state, and a green CI |
| **Risk** | getting i18n and RTL right from the start matters more than anything else; if it is deferred, every page after it is fixed twice |

### Phase 2 — identity and multi-tenancy (17 days)

| Item | Detail |
|------|--------|
| **Output** | full company registration, sign-in / sign-out / refresh, email verification, password reset, sessions, invitations, roles and permissions, **and isolation proven by tests** |
| **Files and modules** | `api/src/modules/{auth,users,organizations,memberships,roles,permissions}`, `common/guards`, `database/prisma-tenant.extension.ts`, `web/src/features/auth`, `web/src/features/users`, `web/src/features/roles` |
| **Depends on** | phase 1 |
| **Exit criterion** | the ISO-01/02/13/14/15/16/17 matrix is green, PERM-01 to PERM-06 is green, and two companies in the database cannot see each other |
| **Risk** | if isolation is built as "a manual check in every service", it breaks after the first 20 routes |

### Phase 3 — core support (22 days)

| Item | Detail |
|------|--------|
| **Output** | customers, departments, tickets in full (list, create, detail, messages, internal notes, attachments, activity), a demo seed |
| **Files and modules** | `api/src/modules/{customers,departments,tickets,attachments,files}`, `tickets/domain/ticket-state.machine.ts`, `web/src/features/{customers,departments,tickets}`, `prisma/seed.ts` |
| **Depends on** | phase 2 |
| **Exit criterion** | a ticket can be created, assigned, replied to, resolved and reopened, an internal note can never appear in any customer view, and the seed produces a complete company with Arabic and English data |
| **Risk** | the largest phase. If it is split, split it into two: (3a) customers, departments and files, (3b) tickets |

### Phase 4 — connection (13 days)

| Item | Detail |
|------|--------|
| **Output** | live conversations, a typing indicator, presence, in-app and email notifications, preferences |
| **Files and modules** | `api/src/gateways/realtime.gateway.ts`, `modules/{conversations,messages,notifications}`, `jobs/queues/{mail,notifications}.ts`, `web/src/features/conversations`, `web/src/features/notifications` |
| **Depends on** | phase 3 (messages and attachments) |
| **Exit criterion** | a message arrives live, reconnection does not duplicate it, a user who is not a member cannot join, and a new notification appears without refreshing the page |
| **Risk** | notifications depend on Redis and BullMQ; if Redis is not available locally, a documented fallback path is needed |

### Phase 5 — advanced logic (14 days)

| Item | Detail |
|------|--------|
| **Output** | a complete SLA (policies, calendar, holidays, calculation, warnings, breaches), a knowledge base in two languages, satisfaction ratings |
| **Files and modules** | `modules/sla`, `sla/domain/sla-calculator.ts`, `jobs/queues/sla-scan.ts`, `modules/knowledge-base`, `modules/csat`, `web/src/features/{sla,knowledge-base}` |
| **Depends on** | phase 3 (tickets), phase 4 (notifications) |
| **Exit criterion** | the 14 SLA test cases in `06-business-rules.md` §2.4 are all green, a breach is recorded once, and an article exists in two languages with two independent states |
| **Risk** | time and daylight-saving arithmetic — tested before it is used in the interface |

### Phase 6 — analytics (11 days)

| Item | Detail |
|------|--------|
| **Output** | a dashboard on real metrics, five reports, CSV/XLSX/PDF export |
| **Files and modules** | `modules/analytics`, `jobs/queues/reports-export.ts`, `web/src/features/dashboard`, `web/src/features/reports` |
| **Depends on** | phases 3 and 5 |
| **Exit criterion** | every number on the dashboard matches a direct query against the database, and a report respects the user's permission and scope |
| **Risk** | an Arabic PDF needs an embedded font and server-side generation |

### Phase 7 — business management (15 days)

| Item | Detail |
|------|--------|
| **Output** | plans, subscriptions, limits, invoices and payment simulation, the platform area, company settings, the permission matrix in the interface, the audit screen |
| **Files and modules** | `modules/{subscriptions,billing,platform-admin,audit-logs}`, `web/src/features/{billing,settings}`, `web/src/app/admin-platform` |
| **Depends on** | phase 2 (roles), phase 6 (usage in the metrics) |
| **Exit criterion** | exceeding a limit is actually refused in the API, the simulated payment is stated clearly, and the platform area is completely isolated |
| **Risk** | mixing "simulated" with "real payment" in wording or in the interface — forbidden |

### Phase 8 — quality and security (18 days)

| Item | Detail |
|------|--------|
| **Output** | unit, integration and E2E tests, a security review, an RTL review, an accessibility review, a performance review |
| **Files and modules** | `**/*.spec.ts`, `apps/api/test/*.e2e-spec.ts`, `apps/web/e2e/*.spec.ts`, `docs/security.md` |
| **Depends on** | everything before it |
| **Exit criterion** | the full matrix (ISO 25 + PERM 15 + TST 21) is green, and every page is reviewed in four display states and three sizes |
| **Risk** | 18 days is a realistic estimate for a complete testing phase; anyone who lowers it lowers the quality |

### Phase 9 — production readiness (7 days)

| Item | Detail |
|------|--------|
| **Output** | production images, CI/CD, environment setup, deployment, complete documentation, demo accounts, a release |
| **Files and modules** | `docker/*` (production), `.github/workflows/deploy.yml`, `docs/*` (16 documents), `README.md` |
| **Depends on** | phase 8 |
| **Exit criterion** | `docker compose up` works in a clean environment, the migrations run once, and all 26 PART 36 criteria are met |
| **Risk** | hosting — without it there is no real demo link |

---

## 4. Dependencies and the critical path

```mermaid
graph LR
    P1[1. Foundation] --> P2[2. Identity and isolation]
    P2 --> P3[3. Core support]
    P3 --> P4[4. Connection]
    P3 --> P5[5. Advanced logic]
    P4 --> P5
    P5 --> P6[6. Analytics]
    P2 --> P7[7. Business management]
    P6 --> P8[8. Quality]
    P7 --> P8
    P8 --> P9[9. Production]
```

**Critical path:** 1 → 2 → 3 → 5 → 6 → 8 → 9.
**What can run in parallel:** phase 4 and phase 5 (after phase 3), and phase 7 (after phase 2) — if there is more than one person.

---

## 5. The tests of each phase (not one phase at the end)

| Phase | The minimum test before it closes |
|-------|-----------------------------------|
| 1 | build + `/health` + language and theme switching |
| 2 | ISO-01/02/13/14/15/16/17 + PERM-01 to 06 + auth unit tests |
| 3 | a full ticket cycle + internal notes + state transition constraints + ISO-03/04/24 |
| 4 | ISO-07/08/20 + reconnection + no duplicated messages |
| 5 | the 14 SLA cases + a knowledge base in two languages + CSAT once only |
| 6 | the numbers match + the report respects permissions |
| 7 | limits cannot be exceeded + the platform is isolated + payment idempotency |
| 8 | the full matrix |
| 9 | a clean run from zero + the PART 36 criteria |

---

## 6. The honest estimate

### 6.1 The number

| Scenario | Duration |
|----------|----------|
| one capable developer, full time, no surprises | **about 129 working days, roughly 6 months** |
| the same developer against reality (reviews, mistakes, redesigns) | **7 to 8 months** |
| a less experienced developer, full time | **10 to 12 months** |
| part time (4 hours a day) | **18 to 24 months** |

### 6.2 Why that number is not an exaggeration

- 55 tables, around 150 API routes, 53 pages, 34 components, 78 permissions, 45+ mandatory tests.
- A single phase contains database + API + interface + test.
- The 18 "quality and security" days are not a luxury: the specification itself asks for 25 isolation tests, 15 permission tests and 21 tests.

**Note:** an earlier draft of this plan said 57 tables. The implemented schema has 55, which is the
figure used here; `03-database.md` carries the real list and the change log entry for the correction.

### 6.3 How this relates to the current goal

Your stated goal is 1,000 dollars by the end of December 2026, and about three weeks are left. This project will **not** bring in money in December, nor in January. What brings in money is the clinic, the portfolio and the offers. This project is an investment in the level of the work, and its real timeline is months.

**Proposed alternative:** a first version that can be shown in about 60 working days (the detail is in `11-decisions-needed.md`), with the rest as later phases.

---

## 7. The shape of the report at the end of each phase

```
## Phase N report
- Features implemented: (a list tied to requirement codes, e.g. TKT-01 to TKT-09)
- Files created / modified
- Database changes: (tables / columns / indexes / migrations)
- APIs added: (method + path + the permission)
- Tests executed: (how many and which kind) + test results
- Known issues: (plainly, with nothing dressed up)
- Remaining tasks
- Requirements deferred from the phase, and why
```
