# 00 — NexaDesk overview

**Source:** PART 1, PART 2, PART 35.

---

## 1. The product in two lines

NexaDesk is a multi-tenant SaaS platform for customer service management: each company gets its own
workspace where it adds its staff, departments and customers, and runs support tickets,
conversations, reports and its subscription. The platform itself is administered from a Super Admin
area that is completely separate from the company workspaces.

What separates NexaDesk from a simple ticketing system is three things that make it a real
commercial product:

1. **Tenant isolation** — one company cannot see or touch another company's data, not through the
   interface, not through the API, and not through the database.
2. **SLA calculated on a real working calendar** — business hours, holidays and time zones, not a
   subtraction of two dates.
3. **Granular permissions plus auditing** — every permission is enforced in the backend, and every
   important operation has a log that cannot be edited.

---

## 2. The three levels (P2)

| Level | Who uses it | What they see | Route |
|-------|-------------|---------------|-------|
| **Platform Administration** | Platform Super Admin | Every company, plans, subscriptions, platform settings | `/admin-platform` |
| **Organization Workspace** | Owner / Admin / Manager / Support Agent | Their company only: staff, customers, departments, tickets, conversations, reports | `/app` |
| **Customer Portal** | Customer | Their own tickets, their conversations, help articles, service rating | `/portal` |

A fourth level the specification does not name explicitly but the design needs: **the public site**
(`/`, plans and pricing, terms, privacy) — it serves a visitor before they sign up.

---

## 3. Users and roles (P2, P9)

| Role | Scope | Note |
|------|-------|------|
| Platform Super Admin | The whole platform | Isolated from company accounts (P21) |
| Organization Owner | One company | The last active Owner cannot be removed (P9) |
| Organization Admin | One company | Near-complete administration except company ownership |
| Manager | Department / team | Operational management and reports |
| Support Agent | Their tickets / department | Day-to-day work |
| Customer | Their own data | Separate portal |
| **Custom Roles** | One company | Custom roles with selected permissions (P2, P9) |

---

## 4. Modules

| # | Module | What it does | Source |
|---|--------|--------------|--------|
| M01 | Foundation & i18n | Monorepo, design, translation, RTL/LTR | P3, P4, P34 |
| M02 | Auth & Sessions | Sign-up, sign-in, email verification, password reset, sessions | P7, P28 |
| M03 | Organizations & Tenancy | The company, settings, membership, invitations, data isolation | P8, P25 |
| M04 | Roles & Permissions | Roles, permissions, custom roles | P9 |
| M05 | Users & Departments | Staff and department management | P9, P10 |
| M06 | Customers (CRM) | Customer profile, notes, history | P11 |
| M07 | Tickets | Tickets, messages, attachments, activity, states | P12 |
| M08 | Conversations (Realtime) | Live conversations over Socket.IO | P13 |
| M09 | SLA | Policies, business hours, holidays, calculation, breaches | P14 |
| M10 | Knowledge Base | Articles, categories, translations, feedback | P15 |
| M11 | Notifications | In-app and email notifications, preferences, BullMQ | P16 |
| M12 | Analytics & Reports | KPIs, charts, exportable reports | P17 |
| M13 | Customer Satisfaction | Rating after resolution | P18 |
| M14 | Audit Logs | A log of operations that cannot be edited | P19 |
| M15 | Subscriptions & Billing | Plans, limits, invoices, simulated payment | P20 |
| M16 | Platform Admin | The super admin area | P21 |
| M17 | Settings | Personal, company, security and notification settings | P22 |
| M18 | Files & Search | File storage, global search | P23, P24 |

---

## 5. The numbers that define the size of the work

These numbers are not there to scare anyone; they are the basis of the estimates in
`10-roadmap.md`:

| Item | Count |
|------|-------|
| Specification parts | 37 |
| Functional modules | 18 |
| Database tables required by name in P25 | 44 |
| Additional tables needed (relations and logs not named in P25) | 13 |
| Reference API routes in P27 | ~45 |
| API routes actually needed once every function is covered | ~150 |
| Default roles plus custom roles | 6 + open |
| Granular permissions | 78 (65 inside the organization) |
| Interface pages (public + auth + app + portal + platform) | 53 |
| Shared interface components | 34 |
| Languages × display modes | 2 × 2 (Arabic/English × light/dark) |
| Implementation phases | 10 (Phase 0 → 9) |

---

## 6. Glossary

These terms recur in every document, and one meaning was agreed for each:

| Term | What it means exactly in NexaDesk |
|------|-----------------------------------|
| **Tenant / Organization** | The subscribing company. Every operational data row must be tied to an `organization_id`. |
| **Membership** | The relation of a user to a company plus the role inside it. A user can be a member of more than one company (the decision is in `11-decisions-needed.md`). |
| **Platform Super Admin** | A user that belongs to no company. Does not count as a Membership. |
| **Ticket** | A support request with a number, state, priority, department, assignee and SLA. |
| **Conversation** | A live conversation channel between a customer and the team. It may be tied to a ticket or stand alone. |
| **Internal Note** | An internal message on the ticket that the customer never sees. |
| **SLA Policy** | A response and resolution time policy tied to a priority, with business hours and holidays. |
| **First Response** | The first public (not internal) reply from the company team on the ticket. |
| **Resolution** | The `Resolved` state — not `Closed`. The difference matters in SLA calculation. |
| **Business Hours** | A weekly schedule of working times plus holidays and a time zone, used in the calculation. |
| **Plan Limit** | A numeric limit in the plan (users/customers/tickets/storage). |
| **Trial** | A time-limited trial subscription with full or limited permissions depending on the plan. |
| **Idempotency Key** | A key that prevents a repeated operation if a request is sent twice (important for money and messages). |
| **Soft Delete** | A deletion marker (`deleted_at`) instead of a physical delete, to preserve related records. |
| **RLS** | Row-Level Security in PostgreSQL: the database itself refuses another company's rows. |
| **Design Token** | A named design value (`--color-primary-600`) instead of a hardcoded value. |
| **Logical Properties** | CSS properties that work with direction (`margin-inline-start`) instead of `left/right`. |

---

## 7. Scope boundaries — what the product does and does not do

**It does:** multi-tenant support management, tickets, live conversations, SLA, a knowledge base,
reports, subscriptions with limits, a platform administration area, auditing.

**It does not do (and will stay out of scope in every phase):**
- Real money collection — payment is a documented simulation (P20 says so explicitly).
- External support channels such as WhatsApp or phone calls — the specification names in-app and
  email only (P16).
- Real virus scanning — a documented integration point only (P23, P28).
- Security certifications or legal compliance — claiming them is forbidden (P28).
- Native mobile applications — responsive web only (P5).

---

## 8. The size, honestly

This specification is the specification of a complete commercial product, not a portfolio project.
Built to all the standards in PART 36, it is months of work for a small team. The numeric detail and
the phase estimates are in `10-roadmap.md`, and the proposed scope for a first presentable version is
in `11-decisions-needed.md`.

**Read next:** `01-requirements.md` if you want to see every requirement, or
`11-decisions-needed.md` if you want to start with the decisions.
