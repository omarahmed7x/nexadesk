# NexaDesk — Design Documentation

> **Status note.** The documents below are the Phase 0 delivery exactly as it was written, and are
> kept as the architectural reference the code follows. What has been built since: phases 1 to 7
> (foundation, identity and multi-tenancy, the support foundation, conversations and the portal,
> SLA and knowledge base with CSAT, analytics, and business management with platform
> administration). Each phase has a report in `docs/reports/`, and the current state of the project
> with the phase table lives in the repository `README.md`.

**State:** Phase 0 complete — design and documentation only, no application code, no scaffolding.
**Single source of requirements:** `nexadesk-spec.md` (37 parts), written by Omar.
**Delivery date:** 9 December 2026.

---

## How to read this folder

The order below is the suggested reading order. Each file stands on its own: you can open any one
of them and understand it without going back to another, and related files are listed at the end of
each one.

| # | File | Answers | Spec parts |
|---|------|---------|------------|
| 0 | `00-overview.md` | What the product does, who uses it, the modules, the vocabulary, and the real size of the work | 1, 2, 35 |
| 1 | `01-requirements.md` | Every requirement in the specification, numbered and sourced — nothing is dropped | all parts |
| 2 | `02-architecture.md` | Architecture: diagrams, module boundaries, NestJS/Prisma/PostgreSQL/Redis/BullMQ/Socket.IO, layers, Docker | 3, 8, 26, 29, 32, 34 |
| 3 | `03-database.md` | ERD and the full database design: 44 tables, keys, relations, deletion, indexes, retention | 25 |
| 4 | `04-security.md` | Security and tenant isolation: threat model, isolation layers, isolation proven by tests | 8, 28 |
| 5 | `05-permissions.md` | Permission matrix, custom roles, the data scope of each role | 9 |
| 6 | `06-business-rules.md` | Ticket lifecycle, SLA calculation, plan limits and money, notifications, auditing | 12, 14, 16, 18, 19, 20 |
| 7 | `07-api.md` | API conventions, route catalogue, WebSocket contract, webhooks | 27 |
| 8 | `08-design-system.md` | Visual identity, design tokens, the component library, motion, RTL/LTR, dark mode, accessibility | 4, 5 |
| 9 | `09-ui-spec.md` | Page by page: content, states, mobile, permissions | 6, 11, 12, 17, 21, 22 |
| 10 | `10-roadmap.md` | Phase plan, files and modules, ordering, honest time estimates | 35, 36, 37 |
| 11 | `11-decisions-needed.md` | Decisions that needed approval before Phase 1, plus risks and the first shippable scope | 20, 32, 35, 37 |

---

## Environment state after the migrations

A new organization registered from the screen or the API receives a working default SLA policy
(four business hours to first response, 24 business hours to resolution, waiting on the customer
pauses the clock) inside the same registration transaction, so there is no manual setup step after
sign-up. Older organizations were covered by migration `20261211020000_default_sla_policy_backfill`.
Details in `03-database.md` §4.7 and `06-business-rules.md` §2.5.

## Document conventions

**Requirement numbering.** Every requirement has a stable code such as `TKT-12`, and that code is
what travels through the code, the tests and the phase reports. The code does not change if the
order changes.

**Source.** Every requirement carries the part number of the specification it came from (`P12`
means PART 12). A requirement drawn from more than one part is written `P12+P19`.

**Type.**
- `Function` — something the user sees and does.
- `Rule` — business logic or a constraint on the data.
- `Non-functional` — security, performance, design, documentation, testing.
- `Decision` — a point the specification is silent about or contradicts itself on, and which needs
  a decision.

**Priority.** `Essential` (the product does not work without it) — `Important` (needed before a
commercial launch) — `Later` (built in a later phase).

**Design status.** Each document states plainly what is fully designed and what is designed only in
outline and needs detail at implementation time.

---

## What this delivery deliberately does not contain

- No `apps/` or `packages/` directory, and no React or NestJS code.
- No `package.json` and no `schema.prisma` file — the schema design is written out in full in
  `03-database.md` so it can be reviewed before it becomes code.
- No Dockerfiles as files — their full design is in `02-architecture.md` and is ready to be copied
  verbatim in Phase 1.
- No screens as images — the screen specification is written in detail in `09-ui-spec.md`; the
  actual visual design starts in Phase 1 with the design tokens.

The reason for all of it is one thing: PART 37 said the architecture design is reviewed before a
single line of code. This delivery is what gets reviewed.
