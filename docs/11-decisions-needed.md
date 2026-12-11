# 11 — Decisions that need approval, the risks, and the proposed scope

**Source:** PART 20 (payments), PART 32 (Docker and deployment), PART 35 (phases), PART 37 (getting
started).
**This document is separate from the delivery itself:** the first part is decisions, the second risks,
the third scope. No line of code before those decisions are settled.

---

# Part one: decisions that need approval

Every decision is written the same way: the question, the options, my recommendation, and what changes
if you choose otherwise.

## Blocking decisions (needed before Phase 1)

### D-01 — Docker, or running directly on Windows?

| | Option | Detail |
|---|--------|--------|
| A | **Docker Desktop** (my recommendation) | everything in one command: `docker compose up --build`. PostgreSQL and Redis run exactly as in production |
| B | a manual install on Windows | a PostgreSQL installer plus Redis (Memurai or WSL2), then `pnpm dev` by hand |
| C | both | Docker as the basis, with a manual guide as the fallback |

**What Docker really needs:** Windows 10 or 11, 64-bit, at least **8 GB of RAM**, virtualisation enabled
in the BIOS, and WSL2. Source: the official Docker Desktop requirements.

**Why not plain Redis?** Redis has no official Windows build. The official alternatives are Memurai (a
free developer edition), WSL2, or Docker.

**The cost of choosing something other than my recommendation:**
- If you choose (B): every environment update needs manual steps, Redis behaves differently on Windows,
  and any setup mistake costs more time. Expect three to five extra days spread across the project, plus
  the risk that Redis behaves differently from production.
- If you choose (C): an extra day to document both paths, and the risk that the two paths drift apart
  over time.

**What I need from you:** your machine's specifications (RAM, Windows version, whether virtualisation is
enabled), and whether you can install Docker Desktop.

---

### D-02 — Scope: the full specification, or a first version?

| | Option | Duration | Result |
|---|--------|----------|--------|
| A | the full specification (ten phases) | about 129 working days | a product matching the specification, ready to sell as a product |
| B | **a first presentable version** (my recommendation) | about 65 working days | a product that actually works and can be sent to a customer, with the rest in later phases |
| C | a portfolio slice | about 45 working days | a strong demo, not a complete product |

**My recommendation: (B).** The reason is that "a complete product" to the standards in PART 36 means
six months at least, which does not match your current goal. A first version gives you something that
runs and can be shown, and the rest is built on top without a rewrite.

**The cost of choosing something other than my recommendation:**
- (A): six or more months before anything presentable. No income before that, and nothing to send to a
  customer.
- (C): faster, but with no SLA, no notifications and no subscriptions — closer to a demo than a product.

**The full scope detail is in part three below.**

---

### D-03 — Row-level security in the database from the start?

| | Option | Detail |
|---|--------|--------|
| A | **yes, on the sensitive tables** (my recommendation) | a policy on seven tables: tickets, ticket_messages, customers, conversations, conversation_messages, stored_files, audit_logs |
| B | the application only (Prisma plus guards) | faster, and less operational complexity |
| C | deferred to a later phase | which means rewriting every query afterwards |

**The cost of (B):** isolation depends on code discipline. One new query that forgets the condition is a
leak. Tests catch most cases, not all of them.
**The cost of (A):** two to three extra days, and every transaction opens with `SET LOCAL`. Any query
outside a transaction returns zero rows — that is deliberate, and it can be annoying during development.

**Why I recommend (A):** PART 8 says explicitly to study RLS as an extra defence layer, and isolation is
the most important asset in the product. Those seven tables are the ones where a leak hurts.

---

### D-04 — The agent's data scope

| | Option | Meaning |
|---|--------|---------|
| A | **their own tickets plus unassigned ones in their department** (my recommendation) | they can pick up new tickets in their department |
| B | their own tickets only | more precise, but a manager has to assign everything |

**The cost of (B):** every new ticket has to pass through a manager, which slows the team down in the
demo.
**The cost of (A):** an agent sees tickets that are not theirs (inside their department) — acceptable
operationally, and it needs a clarification in the interface.

---

### D-05 — One role per membership, or more?

| | Option |
|---|--------|
| A | **one role** (my recommendation) — as the specification says, "change role" |
| B | multiple roles through a `membership_roles` table |

**The cost of (B):** two extra days, more complexity in the permission and scope calculation, and no
explicit requirement asking for it.

---

### D-06 — Live conversations in the first version?

| | Option | Cost |
|---|--------|------|
| A | **yes, a limited version** (my recommendation): messages, a typing indicator, an unread counter | about six days |
| B | no, deferred | saves six days, and loses the strongest "wow" element in the demo |
| C | the full version (presence, read state, smart reconnection) | about 13 days |

---

### D-07 — Payments: simulated or a real gateway?

| | Option |
|---|--------|
| A | **a documented simulation** (my recommendation, and what the specification says) |
| B | a real gateway (Paymob, Fawry, Stripe) |

**The cost of (B):** a commercial account, paperwork, a review, a security approval and failure tests.
Not available before the end of December in any case, and it brings legal and financial obligations with
it.

---

### D-10 — Customer portal sign-in: a decision already taken

**The decision (taken by the owner, 10 December 2026, 11:33 AM):** the customer gets **a real account**
tied to their row in `customers`.

| | Option | Decision |
|---|--------|----------|
| A | **a real customer account tied to `customers.user_id`** | **chosen** |
| B | a one-time link sent by email | rejected |
| C | deferring the portal beyond the first version | rejected |

**Why (A) is cleaner:** it uses the same session and permission system that already exists, needs no
token table per sign-in, and the customer stays signed in while the session is alive. And
`customers.user_id` was already in the database design from phase zero (C-01 in
`docs/01-requirements.md`).

**The design agreed before any code:**

1. **The session:** the same `user_sessions` (its `organization_id` is already optional). The token
   carries the user type — team member or customer — and a customer token also carries `customer_id`.
2. **Permissions:** the seven `portal.*` keys defined in `docs/05-permissions.md` are added to the
   permission catalogue, with a system role called `portal_customer` per organization (`roles.is_system`)
   that is never assigned to team memberships.
3. **Isolation, in two layers:**
   - the application layer: every portal query is filtered by the session's `customer_id`, and any row
     belonging to another customer returns 404;
   - the database layer: a **restrictive** policy on `tickets`, `ticket_messages`, `conversations`,
     `conversation_messages`, `customers` and `message_attachments` saying that when `app.customer_id` is
     set on the session, a row must belong to that same customer. Team sessions never set that variable,
     so their behaviour is unchanged.
4. **One new table:** `customer_account_tokens` (the token hash, the purpose — set a password or reset
   it, the expiry, single use, RLS). The customer account is created by an invitation from the customer
   screen, and the link goes out by email.
5. **Screens:** `/portal/login`, `/portal/accept` (set the password from the link), `/portal` (my tickets
   and opening a conversation), `/portal/tickets/:id` (public messages only, no internal notes),
   `/portal/chat`, `/portal/profile`. It has its own layout without the team navigation, and works in
   Arabic and English, RTL and LTR, day and night, and on mobile.
6. **The team side:** a "customer portal" card on the customer screen: linked or not, a button to create
   an invitation, and a button to revoke access.
7. **Tests:** customer A cannot read customer B's ticket or conversation in the same organization (404),
   internal notes never appear in any portal response, the token is single use and expires, and a team
   token does not work on portal routes or the other way round.

**What is still missing:** real email. Until it works, the invitation link is read from the log in
development only.

---

### D-08 — Email: a provider or logging only? (decided: Resend)

**The decision (10 December 2026, 3:31 PM):** Omar chose **Resend** for real email. The full
implementation detail is in [`13-email-delivery.md`](./13-email-delivery.md): a provider behind an
interface, a Redis queue with exponential backoff retries, delivery state in the database, and no token
or key ever reaching the log. The SPF and DKIM records for the domain or subdomain are documented there as
a deployment step, and the proof before the domain exists is done from `onboarding@resend.dev`.

### D-08 — Email: a provider or logging only? (the original options)

| | Option | Detail |
|---|--------|--------|
| A | **logging only in development** (my recommendation at the time) | email is written to the log or a local inbox. No account needed |
| B | Gmail SMTP with your account | needs an app password from your account |
| C | a transactional provider (Resend, Brevo) | a limited free tier, and an account is needed |

**The impact:** without (B) or (C), verification and invitation emails do not actually arrive. The system
runs, but the experience is incomplete. That is documented, not hidden.

**The delivery path until the provider was decided (12:30 PM, 10 December 2026):** the token never enters
a production log, and the choice was (A) with two locks instead of relying on the operator's attention:

1. **The configuration check refuses to start:** `NODE_ENV=production` with `MAIL_DRIVER=log` stops the
   process from booting at all (`src/config/env.ts`), and the message says why: the log writes the message
   body, and every message body carries a single-use link, which is a credential in a file that gets
   shipped and retained.
2. **A second layer in the service:** `MailService.send` throws instead of writing when
   `NODE_ENV=production` and the driver is `log`, even if someone edited the environment by hand.
3. **Redacting the URL in the log:** the token arrives in the query string, and pino logs the whole URL, so
   `src/common/logging/redact-url.ts` replaces the values of `token`, `code`, `signature` and similar with
   `[redacted]` before writing, covered by tests. It was confirmed in practice: a request carrying a token
   was logged as `token=[redacted]` and the token itself never appeared in the log.

What remains: real delivery needs a provider chosen, and until then the invitation link is read from the
development log in the isolated environment only, and that is closed in production by the two locks above.

---

### D-09 — A demo link on the internet?

| | Option | Detail |
|---|--------|--------|
| A | local only | no link to send to a customer |
| B | **free hosting** (my recommendation): a free database (Neon), free Redis (Upstash) and a hosting service | some services ask for a card to verify |
| C | paid hosting | about 5 to 15 dollars a month |

**Why it matters:** on a freelance marketplace, a working demo link is stronger than any description. And
screenshots alone are not enough.

---

## Non-blocking decisions (settled before the phase they belong to)

| # | Decision | Recommendation | Phase |
|---|----------|----------------|-------|
| D-10 | file storage: local disk or S3 | local in development, with the interface ready for S3 | 3 |
| D-11 | custom roles in the first version? | deferred, five fixed roles | 7 |
| D-12 | the default working week | Sunday to Thursday (Egypt), changeable per company | 5 |
| D-13 | digits: Western (123) or Eastern (١٢٣) | Western by default, with an option | 1 |
| D-14 | the automatic close delay after resolution | 72 hours | 5 |
| D-15 | the reopen grace period | 14 days | 5 |
| D-16 | `pending` pauses the SLA clock | yes, and configurable | 5 |
| D-17 | a priority change recalculates the SLA | yes, from the creation time | 5 |
| D-18 | the retention policy (audit two years, conversations two years) | as proposed | 9 |
| D-19 | the repository: private or public? | private plus a showcase file, like the clinic project | 9 |
| D-20 | the terms and privacy pages | draft text marked clearly as not legally reviewed | 9 |

---

# Part two: risks and obstacles

## A. Obstacles on your machine (must be solved before Phase 1)

| # | Obstacle | The reality | The fix |
|---|----------|-------------|---------|
| R-01 | **no Docker** | your machine runs Windows with Laragon and Docker is not installed (as far as I know) | install Docker Desktop — needs at least 8 GB of RAM and virtualisation in the BIOS |
| R-02 | **Redis does not install on Windows** | no official build; the alternatives are Memurai, WSL2 or Docker | with Docker: a ready service. Without it: Memurai Developer (free) |
| R-03 | **PostgreSQL is not installed** | you have MySQL in Laragon, and the specification asks for PostgreSQL | the PostgreSQL installer for Windows (free) or Docker |
| R-04 | **disk and RAM unknown** | I do not know the machine's specifications | I need the numbers from you |
| R-05 | **antivirus** | Defender flagged a ZIP file in the earlier clinic project | an exclusion for the project folder, or Docker (which reduces the problem) |

## B. External service obstacles (not solved by code)

| # | Obstacle | Impact | The fix |
|---|----------|--------|---------|
| R-06 | no email provider | verification, invitations and notifications do not arrive | the interface plus local logging; enabling it needs your account |
| R-07 | no cloud storage | files stay on the local disk | the interface plus a local driver; enabling it needs your account |
| R-08 | no payment gateway | subscriptions are simulated | deliberate in the first version |
| R-09 | no virus scanning | an integration point is disabled | documented clearly, with files left at `scan_status=skipped` |
| R-10 | no hosting | no demo link | needs your decision (D-09) |

## C. Risks in the project itself

| # | Risk | Likelihood | Impact | Mitigation |
|---|------|------------|--------|------------|
| R-11 | **the size is larger than the time available** | certain | high | a first version (D-02), with the rest in phases |
| R-12 | isolation breaks over time | medium | **catastrophic** | the Prisma extension plus RLS plus 25 tests in CI |
| R-13 | SLA complexity (daylight saving, holidays) | high | medium | a pure function plus 14 edge-case tests before the interface |
| R-14 | weak Arabic search | medium | medium | `pg_trgm` plus letter normalisation, and a search engine review if the volume grows |
| R-15 | broken Arabic PDF | medium | low | server-side generation with an embedded font, plus a visual review of every report |
| R-16 | **you cannot explain the code** | high if it is all built in one push | high (a freelancer rejects work that is not theirs) | build in phases, explain each phase, and make changes by hand |
| R-17 | inconsistent interfaces (53 pages) | high | medium | a design system and a component library before any page |
| R-18 | losing the code (it happened before) | medium | high | git from day one, a remote repository, and a backup |
| R-19 | claiming security or compliance | medium | high (reputation) | no claim of any certificate (SEC-27) |
| R-20 | multiple machines and environments (Windows against Linux) | medium | low | Docker as the single path |

---

# Part three: the proposed scope for the first version

## The criterion

A "working first version" means: a customer signs in, sees their company, adds a customer, opens a
ticket, assigns it to an agent, replies, resolves it, and sees real numbers on the dashboard — all of it
in Arabic and English and on mobile — **with no empty button and no fake data**.

## What the first version includes

| Module | What is built | Days |
|--------|---------------|------|
| Foundation | monorepo, Docker, design, i18n, RTL and LTR, themes, the application shell | 9 |
| Identity | company registration, sign-in, verification, reset, sessions, invitations, five roles, 65 permissions inside the company (no custom roles), isolation through RLS | 15 |
| Customers and departments | the full CRM plus departments and their members | 6 |
| Tickets | list, filters, create, detail, messages, internal notes, attachments, activity, state transitions, assignment | 16 |
| Notifications | in-app only plus email through the log | 4 |
| SLA | policies, a working calendar, the calculator, an indicator on the ticket, breaches | 6 |
| Conversations | live messages, a typing indicator, an unread counter | 6 |
| Dashboard | six metrics plus two charts on real data | 4 |
| Demo data | a complete company with Arabic and English data plus ready accounts | 3 |
| Quality | isolation and core permission tests plus an RTL and mobile review | 6 |
| **Total** | | **about 65 working days** |

## What is deferred (and, honestly, is not needed for the demo)

| Deferred | Why | When |
|----------|-----|------|
| Subscriptions, billing and limits | not needed to see the product working | Phase 7 |
| The platform area (Super Admin) | not part of the customer experience | Phase 7 |
| Custom roles and the permission matrix in the interface | five roles are enough for a demo | Phase 7 |
| Knowledge base | an extra feature, not the basis of support | Phase 5 |
| Customer satisfaction (CSAT) | depends on enough real data | Phase 5 |
| Exportable reports (XLSX, PDF) | the dashboard is enough for a demo | Phase 6 |
| Global search | searching one section at a time is enough | Phase 9 |
| The audit screen | recording happens from the start; the screen comes later | Phase 7 |
| The customer portal | shown as a public page later | after the first version |

## The demo path (five minutes)

1. Open the public site in Arabic, switch to English, switch to dark mode.
2. Sign in as the owner: the dashboard has real numbers.
3. Add a customer, open a ticket, assign it to an agent, reply, add an internal note.
4. Sign in as the agent: see the same ticket from another angle, with the internal note visible and the
   customer not seeing it.
5. Open another company's ticket by its id directly: **404**. (This is the most important part of the
   demo.)
6. Watch the SLA indicator move, and a late ticket show red.
7. Mobile: the same path in full with no horizontal scrolling.

## One last honest note

On a freelance marketplace you need **three portfolio pieces**, and you already have three (the clinic
plus two Figma designs). That means this project is **not** what will open the account for you. What opens
it is: a documented account, three pieces shown, and a first proposal written well. This project raises
your **price** afterwards; it does not start the work.

The decision I need from you: do we start with the first version (65 days) or with the smaller slice (45
days) and leave the rest? And if the first, do you want me to go phase by phase and show you after each
one, or larger batches?
