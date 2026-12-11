# 01 — The complete requirements inventory

**Source:** every part of the specification (PART 1 to PART 37).
**Purpose:** every sentence in the specification has a row here. If a requirement is not in this table,
it is not in the project.

---

## How to read the tables

| Column | Meaning |
|--------|---------|
| **Code** | a stable identifier that travels into the code, the tests and the phase reports. It does not change. |
| **Requirement** | the requirement text, shortened without losing meaning. |
| **Source** | the part number in the specification. `P12` means PART 12. |
| **Type** | function / rule / non-functional / decision. |
| **Priority** | essential (the product does not work without it) / important (before launch) / later. |
| **Phase** | the phase number in `10-roadmap.md` where it is built. |

**A note on the last column:** a row typed `decision` means the specification is silent or contradicts
itself, and the decision is raised in `11-decisions-needed.md`. The requirement itself is fixed; what
varies is the way it is done.

---

## 0. Process and commitment rules (PART 1, PART 37)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| PROC-01 | read the specification in full before starting | P1 | non-functional | essential | 0 |
| PROC-02 | ignoring a requirement or shortening a module is forbidden | P1 | non-functional | essential | all phases |
| PROC-03 | fake data instead of a real backend is forbidden | P1, P36.26 | non-functional | essential | all phases |
| PROC-04 | buttons that do nothing are forbidden | P1, P36.3 | non-functional | essential | all phases |
| PROC-05 | empty pages are forbidden | P1 | non-functional | essential | all phases |
| PROC-06 | hardcoded data on the dashboard instead of the database is forbidden | P1, P17 | non-functional | essential | 6 |
| PROC-07 | duplicating business logic in more than one place is forbidden | P1, P26 | non-functional | essential | all phases |
| PROC-08 | business logic inside React components is forbidden | P1 | non-functional | essential | all phases |
| PROC-09 | relying on the frontend to protect permissions is forbidden | P1, P9 | rule | essential | 2 |
| PROC-10 | reaching another company's data by any means is forbidden | P1, P8 | rule | essential | 2 |
| PROC-11 | any temporary solution must be documented, and undocumented temporary solutions are forbidden | P1, P37 | non-functional | essential | all phases |
| PROC-12 | secrets in the code are forbidden | P1, P28, P36.25 | non-functional | essential | 1 |
| PROC-13 | a feature is not complete until it is actually built and tested | P1, P30, P36 | non-functional | essential | all phases |
| PROC-14 | when two requirements conflict: document the conflict and choose the safer, more maintainable option | P1 | rule | essential | all phases |
| PROC-15 | claiming a feature was built or tested when it was not is forbidden | P1, P37 | non-functional | essential | all phases |
| PROC-16 | before each phase: read its requirements, review the files, understand the architecture, identify the affected files | P37 | non-functional | essential | all phases |
| PROC-17 | after each phase: a report with what was built, the files created and changed, the database changes, the APIs, the tests and their results, the known issues, and what remains | P37 | non-functional | essential | all phases |
| PROC-18 | skipping phases is forbidden | P37 | non-functional | essential | all phases |
| PROC-19 | fake authentication is forbidden | P37 | rule | essential | 2 |
| PROC-20 | ignoring TypeScript errors, or hiding them with `any` without a documented reason, is forbidden | P37 | non-functional | essential | all phases |
| PROC-21 | `console.log` instead of proper logging in production is forbidden | P37 | non-functional | essential | 1 |
| PROC-22 | deleting existing data without a safe migration is forbidden | P37 | rule | essential | all phases |
| PROC-23 | a successful build is not proof that a feature is complete | P37 | non-functional | essential | all phases |
| PROC-24 | when a requirement is impossible because of an external service: a clear integration interface plus documentation of what enabling it needs, and claiming it works is forbidden | P37 | non-functional | essential | per module |
| PROC-25 | creating duplicate pages with different designs is forbidden | P37 | non-functional | essential | 1, 9 |
| PROC-26 | changing a finished design without need is forbidden | P37 | non-functional | important | all phases |
| PROC-27 | skipping a phase, or starting application code before the design is approved, is forbidden | P37 | non-functional | essential | 0 |

---

## 1. The product and its users (PART 2)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| PRD-01 | a multi-tenant SaaS platform for managing customer service from one place | P2 | function | essential | 2 |
| PRD-02 | each company has an independent workspace with its settings, staff and customers | P2 | function | essential | 2 |
| PRD-03 | three levels: platform administration, organization workspace, customer portal | P2 | function | essential | 2, 3 |
| PRD-04 | support many companies with complete logical and security isolation | P2, P8 | rule | essential | 2 |
| PRD-05 | six default roles: Super Admin, Owner, Admin, Manager, Support Agent, Customer | P2 | function | essential | 2 |
| PRD-06 | custom roles alongside the default roles | P2, P9 | function | important | 2 |
| PRD-07 | the product is usable for real work, not a prototype | P1, P2 | non-functional | essential | all phases |

---

## 2. The technology stack (PART 3)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| STK-01 | frontend: React, TypeScript, Vite | P3 | non-functional | essential | 1 |
| STK-02 | React Router, Tailwind CSS, shadcn/ui | P3 | non-functional | essential | 1 |
| STK-03 | TanStack Query for data, Zustand for state, React Hook Form with Zod for forms | P3 | non-functional | essential | 1 |
| STK-04 | i18next with react-i18next, Recharts, Lucide, Socket.IO client, date-fns | P3 | non-functional | essential | 1 |
| STK-05 | backend: Node.js, NestJS, TypeScript, REST API | P3 | non-functional | essential | 1 |
| STK-06 | Prisma ORM and PostgreSQL | P3 | non-functional | essential | 1 |
| STK-07 | Redis and BullMQ for background work and caching | P3 | non-functional | essential | 1 |
| STK-08 | Socket.IO for live delivery | P3 | non-functional | essential | 4 |
| STK-09 | JWT, Argon2id, Swagger and OpenAPI | P3 | non-functional | essential | 1, 2 |
| STK-10 | tests: Jest, Supertest, React Testing Library, Playwright | P3 | non-functional | essential | 8 |
| STK-11 | infrastructure: Docker, Docker Compose, GitHub Actions, S3-compatible storage, Nginx where needed | P3, P32 | non-functional | essential | 1, 9 |
| STK-12 | stable versions compatible at the time work starts, recorded in the project files | P3 | non-functional | important | 1 |

---

## 3. Languages and RTL (PART 4)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| I18N-01 | two languages, Arabic `ar` and English `en`, with Arabic as the default | P4.1 | function | essential | 1 |
| I18N-02 | the user changes the language inside the application without signing out | P4.1 | function | essential | 1 |
| I18N-03 | the language changes without a full page reload | P4.1 | function | essential | 1 |
| I18N-04 | the language choice survives signing out and reopening the application | P4.1 | function | essential | 1 |
| I18N-05 | organised translation files: 14 files per language (common, auth, dashboard, tickets, customers, users, departments, conversations, knowledge-base, notifications, reports, billing, settings, validation) | P4.2 | non-functional | essential | 1 |
| I18N-06 | translatable text hardcoded inside components is forbidden — everything goes through translation keys | P4.2 | rule | essential | all phases |
| I18N-07 | Arabic: `dir="rtl"`, the sidebar on the right, menus, alignment and icons in the correct direction | P4.3 | function | essential | 1 |
| I18N-08 | English: `dir="ltr"`, the sidebar on the left, every component adapting | P4.3 | function | essential | 1 |
| I18N-09 | tables, dialogs and input fields support both directions | P4.3 | function | essential | 1 |
| I18N-10 | CSS logical properties instead of `left`/`right` | P4.3 | non-functional | essential | 1 |
| I18N-11 | fixed semantic icons (search, delete, settings) are not mirrored | P4.3 | rule | important | 1 |
| I18N-12 | fields with a fixed content direction: email, phone, URL, ids, serial numbers, technical codes | P4.3 | function | important | 1 |
| I18N-13 | fonts: Alexandria or IBM Plex Sans Arabic for Arabic, Inter for English, with optimised loading and a fallback | P4.4 | non-functional | important | 1 |
| I18N-14 | numbers, currencies, dates, times and percentages formatted through the Intl API | P4.5 | function | essential | 1 |
| I18N-15 | every user has a time zone; dates are stored in UTC and displayed per their settings | P4.5 | rule | essential | 1, 2 |
| I18N-16 | storing a date as translated text is forbidden | P4.5 | rule | essential | all phases |
| I18N-17 | an RTL and LTR acceptance test on every page in four states: Arabic light, Arabic dark, English light, English dark | P4.6 | non-functional | essential | 8 |
| I18N-18 | supporting Arabic is not complete with translated words alone, without the direction and the design | P4.6 | rule | essential | 8 |

---

## 4. The design system and identity (PART 5)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| UI-01 | a modern, premium, minimalist, enterprise, consistent, accessible and responsive design | P5 | non-functional | essential | 1 |
| UI-02 | a conventional admin template or a crowded design is forbidden | P5 | non-functional | essential | 1 |
| UI-03 | visual identity: indigo or blue primary, neutral background, white and slate surfaces, dark text, green success, amber warning, red danger | P5.1 | function | important | 1 |
| UI-04 | every colour is a CSS variable and a design token | P5.1 | non-functional | essential | 1 |
| UI-05 | a collapsible sidebar | P5.2 | function | essential | 1 |
| UI-06 | a top navigation bar with breadcrumbs | P5.2 | function | essential | 1 |
| UI-07 | global search in the top bar | P5.2, P24 | function | important | 9 |
| UI-08 | an organization switcher | P5.2 | function | important | 2 |
| UI-09 | a notification centre with an unread counter | P5.2, P16 | function | essential | 4 |
| UI-10 | a user profile menu | P5.2 | function | essential | 1 |
| UI-11 | a theme switcher (light, dark, system) | P5.2, P5.4 | function | essential | 1 |
| UI-12 | a language switcher | P5.2 | function | essential | 1 |
| UI-13 | 34 shared components: Button, Input, Textarea, Select, MultiSelect, DatePicker, DateRangePicker, Checkbox, Radio, Switch, Tooltip, Dropdown, Popover, Dialog, Drawer, Tabs, Accordion, DataTable, Pagination, Badge, Avatar, AvatarGroup, Card, StatCard, ChartCard, EmptyState, LoadingSkeleton, ErrorState, Toast, ConfirmationDialog, FileUploader, SearchInput, RichTextEditor | P5.3 | function | essential | 1 |
| UI-14 | consistent button sizes, radii, spacing and elevation | P5.3 | non-functional | essential | 1 |
| UI-15 | light and dark themes for every component, chart, table and dialog | P5.4 | function | essential | 1 |
| UI-16 | support for 360, 390, 768, 1024, 1440 and 1920 pixels | P5.5 | function | essential | 1 |
| UI-17 | unintended horizontal overflow is forbidden | P5.5 | non-functional | essential | 8 |
| UI-18 | a designed mobile experience, not a shrunken desktop interface | P5.5 | non-functional | essential | 1 |
| UI-19 | simple motion: dropdown, modal, sidebar, hover, skeleton, toast — with no exaggeration | P5.6 | function | important | 1 |
| UI-20 | support for `prefers-reduced-motion` | P5.6 | non-functional | important | 1 |
| UI-21 | aim at WCAG 2.2 AA: keyboard navigation, focus indicators, screen readers, contrast, semantic HTML, accessible forms, ARIA | P5.7 | non-functional | important | 8 |

---

## 5. Public pages (PART 6)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| PUB-01 | a landing page with sections: header, logo, navigation, hero, product overview, features, benefits, how it works, pricing, FAQ, testimonials, CTA, footer | P6.1 | function | important | 7 |
| PUB-02 | the landing page supports Arabic and English | P6.1 | function | important | 7 |
| PUB-03 | a pricing page with the plans, prices, features and the limits of each plan | P6.1 | function | important | 7 |
| PUB-04 | an about page | P6.1 | function | later | 9 |
| PUB-05 | a contact page with a form to the administration | P6.1 | function | later | 9 |
| PUB-06 | a terms of service page | P6.1 | function | important | 9 |
| PUB-07 | a privacy policy page | P6.1 | function | important | 9 |
| PUB-08 | a professional 404 page | P6.1 | function | important | 1 |

---

## 6. Authentication and sessions (PART 7, PART 28)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| AUTH-01 | seven pages: sign-in, register, forgot password, reset password, email verification, account locked, session expired | P7 | function | essential | 2 |
| AUTH-02 | registration takes: name, email, password, confirmation, company name, acceptance of the terms | P7 | function | essential | 2 |
| AUTH-03 | a successful registration is nine steps: validation, preventing a duplicate email, creating the organization, creating the user, creating the membership, assigning the owner role, the default company settings, a trial subscription where allowed, sending the verification email | P7 | rule | essential | 2 |
| AUTH-04 | those nine steps run in one transaction — any failure rolls everything back | P7, P8 | rule | essential | 2 |
| AUTH-05 | sign-in with email, password and remember me | P7 | function | essential | 2 |
| AUTH-06 | rate limiting on sign-in | P7, P28 | rule | essential | 2 |
| AUTH-07 | a lockout policy after repeated failed attempts plus an account-locked page | P7 | rule | essential | 2 |
| AUTH-08 | refresh token rotation | P7, P28 | rule | essential | 2 |
| AUTH-09 | secure session storage with the ability to revoke a session | P7, P22 | rule | essential | 2 |
| AUTH-10 | storing sensitive access tokens in LocalStorage is forbidden | P7 | rule | essential | 2 |
| AUTH-11 | secure HttpOnly cookies plus proper CSRF protection | P7, P28 | rule | essential | 2 |
| AUTH-12 | Argon2id for storing passwords | P3, P28 | rule | essential | 2 |
| AUTH-13 | email verification through a signed link with an expiry | P7, P25 | function | essential | 2 |
| AUTH-14 | password reset through a signed single-use link | P7, P25 | function | essential | 2 |
| AUTH-15 | a session-expired page with a clear renewal experience | P7 | function | important | 2 |
| AUTH-16 | sign-in and sign-out recorded in the audit log | P19 | rule | essential | 2 |

---

## 7. Multi-tenancy and isolation (PART 8)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| TEN-01 | every company owns: organization id, members, customers, departments, tickets, conversations, SLA policies, knowledge base, settings, subscription | P8 | rule | essential | 2 |
| TEN-02 | the organization id is verified on every operation | P8 | rule | essential | 2 |
| TEN-03 | trusting an `organizationId` from the frontend without verifying the membership is forbidden | P8 | rule | essential | 2 |
| TEN-04 | an organization context on every request | P8 | non-functional | essential | 2 |
| TEN-05 | tenant guards on every protected route | P8 | non-functional | essential | 2 |
| TEN-06 | membership validation (active membership and a live role) | P8 | rule | essential | 2 |
| TEN-07 | scoped database queries — every query confined to the company | P8 | rule | essential | 2 |
| TEN-08 | ownership validation at the entity level (the ticket belongs to the company and the member) | P8 | rule | essential | 3 |
| TEN-09 | transactions in sensitive operations | P8, P26 | rule | essential | 2 |
| TEN-10 | study PostgreSQL RLS as an extra defence layer, and apply it where the design suits it | P8 | decision | important | 2 |
| TEN-11 | tests that attempt to reach another company's data with different ids, all of which must fail | P8, P30 | non-functional | essential | 8 |
| TEN-12 | any data leak between companies through the cache, sockets, reports or export is forbidden | P8, P29 | rule | essential | 4, 6 |

---

## 8. Users, roles and permissions (PART 9)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| USR-01 | the user table shows: avatar, full name, email, role, department, status, last sign-in, created at | P9 | function | essential | 2 |
| USR-02 | add a user | P9 | function | essential | 2 |
| USR-03 | edit a user | P9 | function | essential | 2 |
| USR-04 | deactivate and reactivate a user | P9 | function | essential | 2 |
| USR-05 | invite a user by email | P9, P25 | function | essential | 2 |
| USR-06 | resend an invitation | P9 | function | essential | 2 |
| USR-07 | revoke an invitation | P9 | function | essential | 2 |
| USR-08 | change a user's role | P9 | function | essential | 2 |
| USR-09 | assign a department to a user | P9, P10 | function | essential | 3 |
| USR-10 | view a user's activity | P9, P19 | function | important | 3 |
| USR-11 | deleting the last active owner of the company is forbidden | P9 | rule | essential | 2 |
| USR-12 | five default roles: Owner, Admin, Manager, Agent, Customer | P9 | function | essential | 2 |
| USR-13 | a granular permission system with keys such as `users.view`, `tickets.assign`, `billing.manage` | P9 | function | essential | 2 |
| USR-14 | custom roles | P9 | function | important | 2 |
| USR-15 | a role can hold many permissions | P9 | function | essential | 2 |
| USR-16 | assigning roles to users | P9 | function | essential | 2 |
| USR-17 | permission guards in the backend | P9 | non-functional | essential | 2 |
| USR-18 | a permission matrix interface | P9 | function | important | 7 |
| USR-19 | any permission change is reflected in the backend and the frontend | P9 | rule | essential | 2 |
| USR-20 | the frontend hides what the role cannot do, and the backend refuses it in every case | P9, P28 | rule | essential | 2 |

---

## 9. Departments (PART 10)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| DEP-01 | department fields: name, description, manager, members, state, date created | P10 | function | essential | 3 |
| DEP-02 | create a department | P10 | function | essential | 3 |
| DEP-03 | edit a department | P10 | function | essential | 3 |
| DEP-04 | activate or deactivate a department | P10 | function | essential | 3 |
| DEP-05 | show a department's members | P10 | function | essential | 3 |
| DEP-06 | assign staff to a department | P10 | function | essential | 3 |
| DEP-07 | deleting a department tied to open tickets is refused unless the links are handled safely | P10, P25 | rule | essential | 3 |
| DEP-08 | assigning someone who is not a member of the company as a department manager is forbidden | P12, P8 | rule | essential | 3 |

---

## 10. Customers (PART 11)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| CRM-01 | customer data: name, email, phone, company, avatar, customer type, state, date created | P11 | function | essential | 3 |
| CRM-02 | a customer page with five tabs: overview, tickets, conversations, activity, internal notes | P11 | function | essential | 3 |
| CRM-03 | create a customer | P11 | function | essential | 3 |
| CRM-04 | edit a customer | P11 | function | essential | 3 |
| CRM-05 | deactivate a customer | P11 | function | essential | 3 |
| CRM-06 | search and filter customers | P11 | function | essential | 3 |
| CRM-07 | export customers | P11, P17 | function | important | 6 |
| CRM-08 | show the customer's full history | P11 | function | essential | 3 |
| CRM-09 | add an internal note on a customer | P11, P25 | function | essential | 3 |
| CRM-10 | one customer with more than one ticket and more than one conversation | P11 | rule | essential | 3 |
| CRM-11 | a customer does not see another customer's tickets | P12 | rule | essential | 3 |

---

## 11. Tickets (PART 12) — the core module

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| TKT-01 | list columns: ticket number, subject, customer, department, assigned agent, priority, status, date created, last updated, SLA status | P12 | function | essential | 3 |
| TKT-02 | search tickets | P12 | function | essential | 3 |
| TKT-03 | sort by column | P12 | function | essential | 3 |
| TKT-04 | pagination | P12 | function | essential | 3 |
| TKT-05 | advanced filters (department, agent, priority, status, date, SLA) | P12 | function | essential | 3 |
| TKT-06 | saved filters per user | P12 | function | important | 6 |
| TKT-07 | show and hide columns | P12 | function | important | 6 |
| TKT-08 | bulk actions (assign, change status, priority, department) | P12 | function | important | 6 |
| TKT-09 | CSV export from the list | P12 | function | important | 6 |
| TKT-10 | create a ticket with: subject, description, customer, department, category, priority, attachments | P12 | function | essential | 3 |
| TKT-11 | a ticket number that is unique and readable | P12 | rule | essential | 3 |
| TKT-12 | ticket states: open, in progress, pending, resolved, closed, reopened | P12 | function | essential | 3 |
| TKT-13 | define the allowed state transitions and who may make them, and enforce them in the backend | P12 | rule | essential | 3 |
| TKT-14 | the ticket page header: number, subject, status, priority, SLA indicator | P12 | function | essential | 3 |
| TKT-15 | the main content: description, conversation thread, attachments, reply editor | P12 | function | essential | 3 |
| TKT-16 | the sidebar: customer, assigned agent, department, category, priority, status, due date | P12 | function | essential | 3 |
| TKT-17 | an activity timeline with every event: created, assigned, status changed, priority changed, replied, attachment added, resolved, reopened | P12, P25 | function | essential | 3 |
| TKT-18 | an assign-to-me action | P12 | function | essential | 3 |
| TKT-19 | an assign-to-agent action | P12 | function | essential | 3 |
| TKT-20 | a transfer-department action | P12 | function | essential | 3 |
| TKT-21 | a change-priority action | P12 | function | essential | 3 |
| TKT-22 | a change-status action | P12 | function | essential | 3 |
| TKT-23 | an add-reply action (a public reply to the customer) | P12 | function | essential | 3 |
| TKT-24 | an add-internal-note action (the customer never sees it) | P12, P12 | function | essential | 3 |
| TKT-25 | an attach-file action | P12 | function | essential | 3 |
| TKT-26 | a resolve action | P12 | function | essential | 3 |
| TKT-27 | a close action | P12 | function | essential | 3 |
| TKT-28 | a reopen action | P12 | function | essential | 3 |
| TKT-29 | every ticket belongs to one company and to a customer of the same company | P12 | rule | essential | 3 |
| TKT-30 | assigning someone who is not a member of the company to a ticket is forbidden | P12 | rule | essential | 3 |
| TKT-31 | internal notes never appear to the customer in any interface, API or export | P12, P13 | rule | essential | 3 |
| TKT-32 | a customer does not see another customer's tickets | P12 | rule | essential | 3 |
| TKT-33 | important operations on a ticket are recorded | P12, P19 | rule | essential | 3 |
| TKT-34 | the ticket's full history is preserved | P12, P25 | rule | essential | 3 |
| TKT-35 | deleting tickets permanently in a way that loses related records is forbidden | P12, P25 | rule | essential | 3 |
| TKT-36 | ticket categories per company | P25 | function | essential | 3 |
| TKT-37 | multiple ticket tags per ticket | P25 | function | important | 6 |
| TKT-38 | a ticket due date tied to the SLA policy | P12, P14 | function | essential | 5 |

---

## 12. Live conversations (PART 13)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| COM-01 | live messaging over Socket.IO | P13 | function | essential | 4 |
| COM-02 | a typing indicator | P13 | function | important | 4 |
| COM-03 | online and offline status | P13 | function | important | 4 |
| COM-04 | read receipts | P13 | function | important | 4 |
| COM-05 | message times shown in the user's time zone | P13, P4.5 | function | essential | 4 |
| COM-06 | attachments on messages | P13, P23 | function | essential | 4 |
| COM-07 | message history with pagination | P13 | function | essential | 4 |
| COM-08 | reconnection handled with no lost messages | P13 | rule | essential | 4 |
| COM-09 | an unread message counter | P13 | function | essential | 4 |
| COM-10 | message types: text, image, file, system event | P13 | function | essential | 4 |
| COM-11 | authentication verified during the socket connection | P13 | rule | essential | 4 |
| COM-12 | the user's membership of the conversation is verified before any subscription or send | P13 | rule | essential | 4 |
| COM-13 | conversations isolated by company | P13, P8 | rule | essential | 4 |
| COM-14 | impersonating a user is prevented (the sender comes from the token, not the payload) | P13, P28 | rule | essential | 4 |
| COM-15 | files are validated before they are accepted | P13, P23 | rule | essential | 4 |
| COM-16 | relying on socket rooms alone as a protection mechanism is forbidden | P13 | rule | essential | 4 |
| COM-17 | a message is stored in the database before it counts as received | P13 | rule | essential | 4 |
| COM-18 | message ids and idempotency to prevent duplicates on reconnection | P13, P27 | rule | essential | 4 |

---

## 13. Service level agreements (PART 14)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| SLA-01 | SLA policies with: policy name, priority, first response target, resolution target, business hours, holidays, active | P14 | function | essential | 5 |
| SLA-02 | default values: critical 15 minutes / 2 hours, high 1 hour / 8 hours, medium 4 hours / 24 hours, low 8 hours / 72 hours | P14 | function | essential | 5 |
| SLA-03 | the default values are editable per company | P14 | function | essential | 5 |
| SLA-04 | business hours: a weekly schedule, working days, a start and an end time | P14 | function | essential | 5 |
| SLA-05 | holidays tied to the policy | P14 | function | essential | 5 |
| SLA-06 | a time zone per policy and company | P14, P4.5 | function | essential | 5 |
| SLA-07 | response and resolution times computed on the working calendar rather than by subtracting two dates | P14 | rule | essential | 5 |
| SLA-08 | the clock pauses in pending states according to the company policy | P14 | rule | essential | 5 |
| SLA-09 | working days and holidays taken into account | P14 | rule | essential | 5 |
| SLA-10 | warnings before a breach | P14, P16 | function | essential | 5 |
| SLA-11 | breaches recorded | P14, P25 | function | essential | 5 |
| SLA-12 | the remaining time shown on the ticket | P14, P12 | function | essential | 5 |
| SLA-13 | unit tests for the SLA calculation covering the edge cases (daylight saving, holidays, priority change, reopen, time outside working hours, midnight boundaries) | P14, P30 | non-functional | essential | 5, 8 |

---

## 14. Knowledge base (PART 15)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| KB-01 | pages: knowledge base home, categories, article detail, article editor, article management | P15 | function | important | 5 |
| KB-02 | article fields: title, slug, summary, content, category, author, status, language, published at | P15 | function | important | 5 |
| KB-03 | a rich text editor for articles | P15 | function | important | 5 |
| KB-04 | uploading images inside an article | P15, P23 | function | important | 5 |
| KB-05 | searching articles | P15, P24 | function | important | 5 |
| KB-06 | categories and tags | P15 | function | important | 5 |
| KB-07 | article states: draft, published, archived | P15 | function | important | 5 |
| KB-08 | article feedback | P15 | function | later | 5 |
| KB-09 | related articles | P15 | function | later | 5 |
| KB-10 | Arabic and English content, with each language version having its own publication state | P15 | rule | important | 5 |
| KB-11 | assuming a machine translation is an approved version is forbidden | P15 | rule | important | 5 |
| KB-12 | a slug unique inside the company and the language | P15, P25 | rule | important | 5 |

---

## 15. Notifications (PART 16)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| NTF-01 | events: new ticket, ticket assignment, new reply, status change, SLA warning, SLA breach, new invitation, subscription expiration, payment status change | P16 | function | essential | 4 |
| NTF-02 | two channels: in-app and email | P16 | function | essential | 4 |
| NTF-03 | a notification centre | P16 | function | essential | 4 |
| NTF-04 | an unread counter | P16 | function | essential | 4 |
| NTF-05 | mark as read and mark all as read | P16 | function | essential | 4 |
| NTF-06 | delete a notification | P16 | function | important | 4 |
| NTF-07 | notification preferences per user | P16, P22 | function | important | 4 |
| NTF-08 | background delivery through the queue | P16 | rule | essential | 4 |
| NTF-09 | retry policies and dead-letter handling for failed jobs | P16 | rule | essential | 4 |
| NTF-10 | notifications are confined to the recipient's company — a notification crossing a company is forbidden | P8, P16 | rule | essential | 4 |

---

## 16. Analytics and reports (PART 17)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| RPT-01 | KPI cards: total, open, in progress, pending, resolved, overdue, average response time, average resolution time, customer satisfaction | P17 | function | essential | 6 |
| RPT-02 | charts: tickets over time, by status, by priority, by department, agent performance, SLA compliance, CSAT | P17 | function | essential | 6 |
| RPT-03 | filters: today, last 7, last 30, last 90, a custom range, department, agent, priority | P17 | function | essential | 6 |
| RPT-04 | reports: tickets, agent performance, SLA, customers, departments | P17 | function | important | 6 |
| RPT-05 | export to CSV, XLSX and PDF | P17 | function | important | 6 |
| RPT-06 | every report respects the user's permissions | P17, P9 | rule | essential | 6 |
| RPT-07 | every report is isolated by company | P17, P8 | rule | essential | 6 |
| RPT-08 | every number comes from the database, with hardcoded values forbidden | P1, P17 | rule | essential | 6 |
| RPT-09 | report exports tracked for heavy operations | P25 | function | important | 6 |

---

## 17. Customer satisfaction (PART 18)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| CSAT-01 | send a rating request to the customer after the ticket is resolved | P18 | function | important | 5 |
| CSAT-02 | a rating from 1 to 5 | P18 | function | important | 5 |
| CSAT-03 | fields: rating, optional comment, ticket id, customer id, submitted at | P18 | function | important | 5 |
| CSAT-04 | duplicate ratings for the same ticket prevented according to the system policy | P18 | rule | important | 5 |
| CSAT-05 | the average rating and the satisfaction percentage shown on the dashboard | P18, P17 | function | important | 6 |
| CSAT-06 | a customer cannot rate a ticket that is not theirs | P18, P12 | rule | essential | 5 |

---

## 18. Audit logs (PART 19)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| AUD-01 | log fields: actor, organization, action, entity type, entity id, previous values, new values, timestamp, request context | P19 | function | essential | 2 |
| AUD-02 | record: sign-in, sign-out, user creation, permission changes, ticket assignment, ticket status changes, customer updates, settings changes, subscription changes | P19 | rule | essential | 2 to 7 |
| AUD-03 | recording passwords, refresh tokens or unnecessary sensitive data is forbidden | P19, P28 | rule | essential | 2 |
| AUD-04 | logs cannot be edited or deleted by ordinary users | P19 | rule | essential | 2 |
| AUD-05 | logs shown only to a holder of `audit_logs.view` | P9, P19 | function | important | 7 |

---

## 19. Subscriptions and billing (PART 20)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| BIL-01 | four plans: Free, Pro, Business, Enterprise | P20 | function | important | 7 |
| BIL-02 | plan fields: name, description, monthly price, annual price, max users, max customers, max tickets, storage limit, feature flags | P20 | function | important | 7 |
| BIL-03 | subscription states: trial, active, past due, canceled, expired | P20 | function | important | 7 |
| BIL-04 | a pricing page and a plan comparison | P20, P6.1 | function | important | 7 |
| BIL-05 | subscribe, upgrade, downgrade, cancel, renew | P20 | function | important | 7 |
| BIL-06 | an invoice history and billing data | P20 | function | important | 7 |
| BIL-07 | showing usage against the limits | P20 | function | important | 7 |
| BIL-08 | preventing a plan limit from being exceeded, in the backend | P20 | rule | important | 7 |
| BIL-09 | a warning when approaching the limits | P20, P16 | function | important | 7 |
| BIL-10 | deleting a company's data when the subscription ends is forbidden | P20, P25 | rule | essential | 7 |
| BIL-11 | a clear read and write policy after the subscription ends | P20 | decision | important | 7 |
| BIL-12 | every subscription change recorded | P20, P19 | rule | important | 7 |
| BIL-13 | verifying the payment provider's webhooks when integrated | P20, P27 | rule | later | 7 |
| BIL-14 | treating a payment as successful because of a frontend response is forbidden | P20 | rule | essential | 7 |
| BIL-15 | first version: payment simulation stated clearly, with no claim of real collection | P20 | rule | essential | 7 |
| BIL-16 | idempotency for money operations | P27 | rule | important | 7 |

---

## 20. The Super Admin area (PART 21)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| ADM-01 | a completely separate area for platform management | P21 | function | important | 7 |
| ADM-02 | dashboard: total organizations, active, suspended, total users, active subscriptions, trial subscriptions, MRR, platform activity | P21 | function | important | 7 |
| ADM-03 | computing real revenue from simulated payments is forbidden | P21 | rule | important | 7 |
| ADM-04 | organization management: view, search, filter, details, activate, suspend, reactivate, subscription, usage, activity | P21 | function | important | 7 |
| ADM-05 | plan management: create, edit, activate, deactivate, set limits, set features | P21 | function | important | 7 |
| ADM-06 | platform settings: general, email, default language, default theme, security policies, maintenance mode | P21 | function | later | 7 |
| ADM-07 | the Super Admin is isolated from company accounts | P21 | rule | essential | 7 |
| ADM-08 | platform management operations carry additional auditing | P21 | rule | important | 7 |

---

## 21. Settings (PART 22)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| SET-01 | personal settings: name, avatar, email, phone, password, language, theme, time zone | P22 | function | essential | 2 |
| SET-02 | company settings: company name, logo, description, contact email, phone, website, address, default language, time zone, working hours | P22 | function | important | 3 |
| SET-03 | security settings: active sessions, revoke sessions, password update, sign-in history | P22 | function | important | 2 |
| SET-04 | notification settings: email preferences, in-app preferences, notification categories | P22, P16 | function | important | 4 |

---

## 22. File management (PART 23)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| FIL-01 | an independent file service: upload, download, delete, preview | P23 | function | essential | 3 |
| FIL-02 | file metadata | P23, P25 | function | essential | 3 |
| FIL-03 | size and MIME type validation | P23 | rule | essential | 3 |
| FIL-04 | S3-compatible storage | P23, P32 | rule | essential | 3 |
| FIL-05 | storing large files inside PostgreSQL is forbidden | P23 | rule | essential | 3 |
| FIL-06 | validating the file's content, not only its extension | P23, P28 | rule | essential | 3 |
| FIL-07 | disallowed executable files blocked | P23, P28 | rule | essential | 3 |
| FIL-08 | signed URLs where needed | P23, P28 | rule | essential | 3 |
| FIL-09 | files isolated by company and permissions | P23, P8 | rule | essential | 3 |
| FIL-10 | random storage names | P28 | rule | essential | 3 |
| FIL-11 | a documented virus scanning integration point | P23, P28 | decision | later | 9 |

---

## 23. Search (PART 24)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| SRCH-01 | global search across tickets, customers, users, conversations and knowledge articles | P24 | function | important | 9 |
| SRCH-02 | Arabic and English search | P24 | function | important | 9 |
| SRCH-03 | partial matching | P24 | function | important | 9 |
| SRCH-04 | pagination of results | P24 | function | important | 9 |
| SRCH-05 | results aware of the user's permissions | P24, P9 | rule | essential | 9 |
| SRCH-06 | results from another company appearing is forbidden | P24 | rule | essential | 9 |

---

## 24. The database (PART 25)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| DB-01 | 44 tables required by name in 12 groups (platform, identity, organization, CRM, support, communication, SLA, knowledge, notifications, analytics, audit, files) | P25 | non-functional | essential | 1, 3 |
| DB-02 | primary keys and foreign keys | P25 | rule | essential | 1 |
| DB-03 | unique constraints | P25 | rule | essential | 1 |
| DB-04 | indexes | P25 | rule | essential | 1 |
| DB-05 | transactions | P25 | rule | essential | 1 |
| DB-06 | soft delete where needed | P25 | rule | essential | 1 |
| DB-07 | sound cascading policies | P25 | rule | essential | 1 |
| DB-08 | referential integrity | P25 | rule | essential | 1 |
| DB-09 | UUIDs for the entities that suit them | P25 | rule | essential | 1 |
| DB-10 | a clear deletion policy for every relationship | P25 | non-functional | essential | 0 |
| DB-11 | deleting an organization, user or ticket in a way that loses important data, without an administrative procedure and a retention policy, is forbidden | P25 | rule | essential | 1 |
| DB-12 | a documented ERD | P25 | non-functional | essential | 0 |

**Note on DB-01:** 44 is what PART 25 asked for by name. The build has 55 tables; `03-database.md`
carries the real list and the changelog line that records the divergence.

---

## 25. The backend architecture (PART 26)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| BE-01 | modular architecture with the folders modules / common / config / database / jobs / gateways / main.ts | P26 | non-functional | essential | 1 |
| BE-02 | at least 22 modules: auth, users, organizations, memberships, roles, permissions, departments, customers, tickets, conversations, messages, attachments, sla, knowledge-base, notifications, analytics, subscriptions, billing, audit-logs, search, files, platform-admin | P26 | non-functional | essential | 1 |
| BE-03 | controllers receive requests and nothing more | P26 | rule | essential | all phases |
| BE-04 | services hold the business logic | P26 | rule | essential | all phases |
| BE-05 | repositories / a data access layer for reaching the data | P26 | rule | essential | all phases |
| BE-06 | DTOs for input validation | P26 | rule | essential | all phases |
| BE-07 | guards for permissions | P26 | rule | essential | 2 |
| BE-08 | interceptors for shared operations | P26 | rule | essential | 1 |
| BE-09 | exception filters for error handling | P26 | rule | essential | 1 |
| BE-10 | transactions for compound operations | P26 | rule | essential | all phases |
| BE-11 | the whole system inside one giant AppModule is forbidden | P26 | rule | essential | 1 |

**Note on BE-02:** the plan asked for at least 22 modules. The build has 21 directories under
`apps/api/src/modules`, with some responsibilities combined: organization data is served by auth
(registration), settings and platform-admin, memberships by users and invitations, permissions by
roles, messages by conversations, files by storage, and analytics by dashboard and reports.
`02-architecture.md` describes the structure as built.

---

## 26. The API (PART 27)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| API-01 | every route under `/api/v1` | P27 | non-functional | essential | 1 |
| API-02 | auth routes covered (7 routes) | P27 | function | essential | 2 |
| API-03 | organizations, members and invitations routes covered | P27 | function | essential | 2 |
| API-04 | users and roles routes covered | P27 | function | essential | 2 |
| API-05 | customers and departments routes covered | P27 | function | essential | 3 |
| API-06 | ticket routes covered, including assign / replies / internal-notes / attachments / resolve / reopen | P27 | function | essential | 3 |
| API-07 | conversations and messages routes covered | P27 | function | essential | 4 |
| API-08 | notifications routes covered | P27 | function | essential | 4 |
| API-09 | reports routes covered (overview, tickets, agents, sla) | P27 | function | essential | 6 |
| API-10 | billing routes covered (plans, subscription, subscribe, cancel, invoices) | P27 | function | essential | 7 |
| API-11 | audit and knowledge base routes covered | P27 | function | essential | 5, 7 |
| API-12 | the reference routes are not a final list — every route the system needs is added | P27 | rule | essential | all phases |
| API-13 | every route documented in Swagger with request and response schemas | P27 | non-functional | essential | all phases |
| API-14 | correct HTTP status codes | P27 | rule | essential | 1 |
| API-15 | consistent pagination | P27 | non-functional | essential | 1 |
| API-16 | a consistent error response format | P27 | non-functional | essential | 1 |
| API-17 | idempotency for money operations and operations that can be repeated | P27 | rule | important | 7 |

---

## 27. Security (PART 28)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| SEC-01 | Argon2id for passwords | P28 | rule | essential | 2 |
| SEC-02 | secure cookies | P28 | rule | essential | 2 |
| SEC-03 | refresh token rotation | P28 | rule | essential | 2 |
| SEC-04 | session revocation | P28 | rule | essential | 2 |
| SEC-05 | rate limiting | P28 | rule | essential | 2 |
| SEC-06 | login lockout | P28 | rule | essential | 2 |
| SEC-07 | input validation | P28 | rule | essential | all phases |
| SEC-08 | output encoding | P28 | rule | essential | all phases |
| SEC-09 | XSS protection | P28 | rule | essential | 1 |
| SEC-10 | SQL injection protection (Prisma and safe queries) | P28 | rule | essential | 1 |
| SEC-11 | CSRF protection suited to the authentication method | P28 | rule | essential | 2 |
| SEC-12 | secure CORS | P28 | rule | essential | 1 |
| SEC-13 | security headers | P28 | rule | essential | 1 |
| SEC-14 | request size limits | P28 | rule | essential | 1 |
| SEC-15 | RBAC | P28 | rule | essential | 2 |
| SEC-16 | permission guards | P28 | rule | essential | 2 |
| SEC-17 | organization membership validation | P28 | rule | essential | 2 |
| SEC-18 | resource ownership checks | P28 | rule | essential | 3 |
| SEC-19 | MIME validation, size limits and allowed extensions | P28 | rule | essential | 3 |
| SEC-20 | random storage names and signed URLs | P28 | rule | essential | 3 |
| SEC-21 | a malware scanning integration point | P28 | decision | later | 9 |
| SEC-22 | logging passwords or tokens is forbidden | P28 | rule | essential | 1 |
| SEC-23 | leaking data between companies is forbidden | P28 | rule | essential | 2 |
| SEC-24 | personal data protection and a retention policy | P28 | non-functional | important | 9 |
| SEC-25 | the ability to export a company's data according to permissions | P28 | function | later | 9 |
| SEC-26 | carrying out deletion requests according to the retention policy and legal requirements | P28 | decision | later | 9 |
| SEC-27 | claiming a security or legal certification without specialist review is forbidden | P28 | rule | essential | 9 |

---

## 28. Performance and scaling (PART 29)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| PERF-01 | considered database indexing | P29 | non-functional | essential | 1 |
| PERF-02 | pagination on every list | P29 | non-functional | essential | all phases |
| PERF-03 | query optimisation and avoiding N+1 | P29 | non-functional | essential | all phases |
| PERF-04 | Redis caching with a clear invalidation policy | P29 | non-functional | important | 2 |
| PERF-05 | background processing for heavy work | P29, P16 | non-functional | essential | 4 |
| PERF-06 | lazy loading and code splitting in the frontend | P29 | non-functional | important | 1 |
| PERF-07 | image optimisation | P29 | non-functional | important | 9 |
| PERF-08 | efficient React rendering | P29 | non-functional | important | all phases |
| PERF-09 | connection pooling | P29 | non-functional | essential | 1 |
| PERF-10 | caching sensitive data in a shared cache without company isolation is forbidden | P29 | rule | essential | 2 |
| PERF-11 | health checks | P29 | function | important | 1 |

---

## 29. Tests (PART 30)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| TST-01 | unit tests for the authentication services | P30 | non-functional | essential | 8 |
| TST-02 | unit tests for permissions | P30 | non-functional | essential | 8 |
| TST-03 | unit tests for the ticket logic | P30 | non-functional | essential | 8 |
| TST-04 | unit tests for the SLA calculator | P30, P14 | non-functional | essential | 5, 8 |
| TST-05 | unit tests for the subscription limits | P30 | non-functional | essential | 8 |
| TST-06 | unit tests for the notification rules | P30 | non-functional | essential | 8 |
| TST-07 | integration tests for the database | P30 | non-functional | essential | 8 |
| TST-08 | integration tests for the REST APIs | P30 | non-functional | essential | 8 |
| TST-09 | integration tests for transactions | P30 | non-functional | essential | 8 |
| TST-10 | integration tests for company isolation | P30, P8 | non-functional | essential | 8 |
| TST-11 | integration tests for file upload | P30 | non-functional | essential | 8 |
| TST-12 | integration tests for background jobs | P30 | non-functional | essential | 8 |
| TST-13 | E2E: the full eleven-step path (company registration to report) | P30 | non-functional | essential | 8 |
| TST-14 | negative E2E: a customer reaching someone else's ticket | P30 | non-functional | essential | 8 |
| TST-15 | negative E2E: an employee reaching another company | P30 | non-functional | essential | 8 |
| TST-16 | negative E2E: using a permission that was not granted | P30 | non-functional | essential | 8 |
| TST-17 | negative E2E: uploading a disallowed file | P30 | non-functional | essential | 8 |
| TST-18 | negative E2E: resending a money request | P30 | non-functional | essential | 8 |
| TST-19 | E2E: changing the language mid-work and switching between RTL and LTR | P30 | non-functional | essential | 8 |
| TST-20 | E2E: every page on mobile | P30, P5.5 | non-functional | essential | 8 |
| TST-21 | a test is not successful without actually running it and checking the result | P30 | rule | essential | 8 |

---

## 30. Demo data (PART 31)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| SEED-01 | a professional seed script | P31 | non-functional | important | 3 |
| SEED-02 | demo organization + owner + admin + manager + agents + customers + departments + tickets + conversations + knowledge articles | P31 | non-functional | important | 3 |
| SEED-03 | Arabic and English names in the demo data | P31 | non-functional | important | 3 |
| SEED-04 | real people's data without permission is forbidden | P31 | rule | essential | 3 |
| SEED-05 | demo accounts documented in the README | P31, P33 | non-functional | important | 9 |
| SEED-06 | the default passwords do not work in production | P31 | rule | essential | 9 |

---

## 31. DevOps and deployment (PART 32)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| OPS-01 | a Dockerfile for the frontend | P32 | non-functional | essential | 1 |
| OPS-02 | a Dockerfile for the backend | P32 | non-functional | essential | 1 |
| OPS-03 | Docker Compose running the application + PostgreSQL + Redis | P32 | non-functional | essential | 1 |
| OPS-04 | storage setup | P32 | non-functional | essential | 3 |
| OPS-05 | environment variable templates | P32 | non-functional | essential | 1 |
| OPS-06 | a separate production setup | P32 | non-functional | essential | 9 |
| OPS-07 | GitHub Actions: install, type check, lint, unit, integration, build frontend, build backend | P32 | non-functional | important | 9 |
| OPS-08 | `docker compose up --build` brings the development environment up easily | P32 | non-functional | essential | 1 |
| OPS-09 | instructions for creating the database, the migrations and the seed | P32 | non-functional | essential | 1 |
| OPS-10 | running migrations at random while several replicas start at once is forbidden | P32 | rule | important | 9 |
| OPS-11 | the workflow fails when there are critical errors | P32 | rule | important | 9 |

---

## 32. Documentation (PART 33) and project structure (PART 34)

| Code | Requirement | Source | Type | Priority | Phase |
|------|-------------|--------|------|----------|-------|
| DOC-01 | a `docs` folder with 16 documents: product-requirements, software-architecture, database-design, erd, api-reference, authentication-flow, authorization-matrix, multi-tenancy, business-rules, sla-logic, localization-and-rtl, security, testing-strategy, deployment, user-guide, developer-guide | P33 | non-functional | important | all phases |
| DOC-02 | a professional README: introduction, features, screenshots, architecture, tech stack, installation, environment variables, database setup, Docker setup, demo accounts, API documentation, testing, deployment | P33 | non-functional | important | 9 |
| DOC-03 | fake images presented as real screenshots are forbidden | P33 | rule | essential | 9 |
| STR-01 | monorepo: apps/web, apps/api, packages/shared, packages/config, docs, docker, .github | P34 | non-functional | essential | 1 |
| STR-02 | the specified frontend structure (app, assets, components, features/*, layouts, hooks, lib, locales, routes, services, stores, styles, types) | P34 | non-functional | essential | 1 |
| STR-03 | the specified backend structure (modules, common, config, database, jobs, gateways, main.ts) | P34 | non-functional | essential | 1 |
| STR-04 | a clear separation between components and modules | P34 | rule | essential | all phases |

---

## 33. Definition of done (PART 36)

| Code | Requirement | Source | Type | Priority |
|------|-------------|--------|------|----------|
| DOD-01 | the frontend is actually connected to the backend | P36 | non-functional | essential |
| DOD-02 | every core page works | P36 | non-functional | essential |
| DOD-03 | every core button does its job | P36 | non-functional | essential |
| DOD-04 | authentication works | P36 | non-functional | essential |
| DOD-05 | multi-tenancy works, with isolation tests | P36 | non-functional | essential |
| DOD-06 | roles and permissions work | P36 | non-functional | essential |
| DOD-07 | tickets work end to end | P36 | non-functional | essential |
| DOD-08 | live conversations work | P36 | non-functional | essential |
| DOD-09 | notifications work | P36 | non-functional | essential |
| DOD-10 | the SLA works according to the business rules | P36 | non-functional | essential |
| DOD-11 | reports run on real data | P36 | non-functional | essential |
| DOD-12 | the knowledge base works | P36 | non-functional | essential |
| DOD-13 | demo subscriptions work | P36 | non-functional | essential |
| DOD-14 | the Super Admin area works | P36 | non-functional | essential |
| DOD-15 | Arabic works completely | P36 | non-functional | essential |
| DOD-16 | English works completely | P36 | non-functional | essential |
| DOD-17 | RTL and LTR work on every page | P36 | non-functional | essential |
| DOD-18 | light and dark mode work | P36 | non-functional | essential |
| DOD-19 | responsive design works | P36 | non-functional | essential |
| DOD-20 | database migrations work | P36 | non-functional | essential |
| DOD-21 | Docker works | P36 | non-functional | essential |
| DOD-22 | the core tests pass | P36 | non-functional | essential |
| DOD-23 | Swagger is available | P36 | non-functional | essential |
| DOD-24 | the README is complete | P36 | non-functional | essential |
| DOD-25 | secrets in the repository are forbidden | P36 | non-functional | essential |
| DOD-26 | fake or mocked core functionality is forbidden | P36 | non-functional | essential |

---

## 34. Coverage count

| Group | Requirements | Group | Requirements |
|-------|--------------|-------|--------------|
| Process rules (PROC) | 27 | Product (PRD) | 7 |
| Stack (STK) | 12 | Languages and RTL (I18N) | 18 |
| Design (UI) | 21 | Public pages (PUB) | 8 |
| Authentication (AUTH) | 16 | Multi-tenancy (TEN) | 12 |
| Users (USR) | 20 | Departments (DEP) | 8 |
| Customers (CRM) | 11 | Tickets (TKT) | 38 |
| Conversations (COM) | 18 | SLA | 13 |
| Knowledge base (KB) | 12 | Notifications (NTF) | 10 |
| Reports (RPT) | 9 | Customer satisfaction (CSAT) | 6 |
| Audit (AUD) | 5 | Billing (BIL) | 16 |
| Super Admin (ADM) | 8 | Settings (SET) | 4 |
| Files (FIL) | 11 | Search (SRCH) | 6 |
| Database (DB) | 12 | Backend (BE) | 11 |
| API | 17 | Security (SEC) | 27 |
| Performance (PERF) | 11 | Tests (TST) | 21 |
| Demo data (SEED) | 6 | DevOps (OPS) | 11 |
| Documentation (DOC) | 3 | Project structure (STR) | 4 |
| Definition of done (DOD) | 26 | | |
| **Total** | **465 requirements** | | |

**Note:** these requirements are not the same size. `TKT-10` (the create-ticket form) is many times
smaller than `SLA-07` (computing an SLA on a working calendar). The real weight of the work is in
`10-roadmap.md`.

---

## 35. Conflicts and points the specification is silent about

This table is the fruit of analysing the specification: 18 points that either contradict themselves
or are silent about a decision that has to be made. Each has a proposed decision, and the decisions
that need your approval are collected in `11-decisions-needed.md`.

| # | Point | Parts | The conflict or the gap | Proposed decision |
|---|-------|-------|-------------------------|-------------------|
| C-01 | Customer: a user or a customer record? | P2, P9, P11, P25 | P9 lists Customer as a role, P25 makes customers a separate table, and it is unclear whether the customer signs in as a user | the customer is a separate entity in `customers`; if a portal is wanted, it links to `users` through an optional 1:1 relationship |
| C-02 | A user in more than one company? | P5.2, P8, P25 | the organization switcher assumes switching is possible, and there is no explicit text | `memberships` is many-to-many: one user in several companies, with a role per company |
| C-03 | Is the Super Admin a member? | P2, P21, P25 | P21 says isolated from company accounts | the Super Admin is a user with `is_platform_admin=true` and no membership, on a separate path `/admin-platform` |
| C-04 | Is reopened a state or a transition? | P12 | the state is listed as a state, and the natural logic is that it is a transition back to open | stored as a real `reopened` state (respecting the text) while keeping a `reopen_count` counter |
| C-05 | Pausing the SLA clock | P14 | "according to the company policy" without naming the states | a setting per policy: does `Pending` pause the clock? Default: it pauses |
| C-06 | Deleting tickets | P9, P12, P25 | the `tickets.delete` permission exists, and the text forbids permanent deletion | the permission does a soft delete plus archiving, and permanent deletion is administrative only |
| C-07 | Testimonials on the public page | P6.1, P33 | customer quotes are required, and fabricating content is forbidden | the space stays empty or hidden until real customers exist with their permission |
| C-08 | Arabic search | P24, P4 | Arabic and English search required without naming the technology | PostgreSQL: `pg_trgm` + `unaccent` + `tsvector`, reviewing an external search engine if the volume grows |
| C-09 | Generating an Arabic PDF | P17 | PDF export with RTL required | generated on the server with an embedded Arabic font (not printed from the browser) |
| C-10 | The ticket limit in the plan | P20 | "Max Tickets" without naming the period | a monthly limit, counted from `created_at`, shown on the usage screen |
| C-11 | The ticket number format | P12 | "a unique number" without a format | `{ORG_SHORT}-{SEQ}`, such as `ACME-1042`, with the sequence per company, the number for display and the UUID as the key |
| C-12 | Conversations versus ticket messages | P12, P13, P25 | two separate message systems with no stated relationship | `TicketMessages` for official replies and notes, `ConversationMessages` for live chat, and a conversation can be linked to a ticket |
| C-13 | The default language | P4.1, P21, P22 | the platform default is Arabic, and the company and user defaults may differ | order of precedence: user preference, then company setting, then platform setting, then `ar` |
| C-14 | Multiple sessions | P7, P22 | refresh rotation plus a revocable session list without a design | a `user_sessions` table per device, and revoking a session revokes its refresh chain |
| C-15 | Invoices and payments | P20, P25 | PaymentTransactions and Invoices exist, and payment is simulated | documented payment simulation, a documented webhook contract ready to connect, and no claim of collection |
| C-16 | MRR on the platform dashboard | P21 | MRR is required, and computing revenue from simulated payments is forbidden | computed from plan prices times active subscriptions, labelled "estimated (simulated)" |
| C-17 | Storage limits | P20, P23 | a storage limit in the plan with no way to compute it | the sum of `stored_files.size_bytes` per company, checked before every upload |
| C-18 | The archive after a subscription ends | P20, P25 | "a clear read and write policy" without saying what it is | after `Expired`: read only plus export, writes stop, and the data is not deleted |

---

## 36. Requirements that are impossible without an external service

These requirements appear in the specification and cannot be built "for real" without an external
account. The rule applied is PROC-24: a clear integration interface, documentation of what enabling
it needs, and no claim that it works.

| Requirement | External service | The solution in the local environment | Status |
|-------------|------------------|---------------------------------------|--------|
| sending verification email, invitations and notifications (AUTH-13, USR-05, NTF-02) | SMTP / an email provider | MailHog or a written log in development | a `MailProvider` interface plus a local implementation |
| file storage (FIL-04) | S3-compatible | a local disk storage driver behind the same interface | `StorageProvider` behind one interface |
| financial collection (BIL-05) | a payment gateway | full simulation plus a documented webhook | outside the scope of the first version |
| virus scanning (FIL-11, SEC-21) | a scanning service | an integration point explicitly disabled | a `ScanProvider` interface |
| a public demo link | hosting | nothing | needs your decision |
