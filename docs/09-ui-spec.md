# 09 — Page-by-page interface specification

**Source:** PART 6 (public pages), PART 7 (authentication), PART 11/12 (customers and tickets),
PART 17 (reports), PART 21 (the platform), PART 22 (settings), PART 24 (search).
**Related:** visual values in `08-design-system.md`, permissions in `05-permissions.md`.

**A general rule for every page:** five designed states (normal, empty, loading, error, no permission),
two directions, two themes, and three breakpoints. A page missing one of them is incomplete.

---

## 1. Navigation map

### 1.1 The company sidebar (`/app`)

| Group | Items | Permission |
|-------|-------|------------|
| Home | Dashboard | `reports.view` or `reports.view.own` |
| Support | Tickets, Conversations | `tickets.view`, `conversations.view` |
| Customers | Customers | `customers.view` |
| Knowledge | Knowledge base | `knowledge.view` |
| Reports | Reports | `reports.view` |
| Administration | Users, Departments, Roles, SLA | `users.view`, `departments.view`, `roles.view`, `sla.view` |
| Company | Settings, Billing, Audit logs | `settings.view`, `billing.view`, `audit_logs.view` |

**Rule:** an item the user has no permission for **does not appear at all** (it does not appear
disabled). And if they try to open the route directly, they get a 403 with a decent page, not a blank
screen.

### 1.2 The platform sidebar (`/admin-platform`)

Dashboard, Organizations, Plans, Platform settings, Audit — all behind `platform.*` permissions, with
no company item at all.

### 1.3 The customer portal (`/portal`)

Home, My tickets, New ticket, Chat, Help centre, My profile.

---

## 2. Public pages

| Page | Route | Core content | Actions | Special states |
|------|-------|--------------|---------|----------------|
| Landing | `/` | Header (logo, navigation, language, sign-in, CTA) — a hero with a clear headline, a description and a product shot — product overview — features (six cards) — benefits — how it works (three steps) — short pricing — FAQ (six questions) — testimonials (hidden when there is no real content) — closing CTA — footer | free trial, sign-in, language switch | dark mode, full RTL, no fake testimonials |
| Pricing | `/pricing` | four plan cards, a comparison table, the FAQ, a CTA | choose a plan then register | the recommended plan highlighted |
| About | `/about` | who we are, the vision, the team | — | — |
| Contact | `/contact` | a form (name, email, subject, message) plus contact details | send (rate limited) | clear success and error |
| Terms | `/terms` | legal text in both languages | — | last updated date |
| Privacy | `/privacy` | the privacy policy in both languages | — | — |
| 404 | `*` | a large number, a message, a back button | back to home | — |

**An explicit note:** the requirements ask for a testimonials section and there are no real customers.
The decision: build the component and hide it automatically when the list is empty, and writing fake
quotes is forbidden (decision C-07).

---

## 3. Authentication pages

| Page | Route | Fields | Design notes |
|------|-------|--------|--------------|
| Login | `/login` | email, password, remember me, forgot password | a split layout: form plus a visual panel; on mobile the form only |
| Register | `/register` | name, email, password, confirmation, company name, acceptance of the terms | a password strength indicator, a link to the terms |
| Forgot password | `/forgot-password` | email | always the same success message (never reveals whether the email exists) |
| Reset password | `/reset-password?token=` | a new password plus confirmation | an invalid token is a clear error state with a link to request a new one |
| Verify email | `/verify-email?token=` | — | success or failure plus resend |
| Account locked | `/account-locked` | — | the reason, the expiry time, and contact with the owner |
| Session expired | `/session-expired` | — | "your session ended" plus a sign-in button that keeps the destination |

**Shared detail:** every form has a loading state, field-level errors, a general message, and full
keyboard support. The password field has a show and hide button. No email or password in a URL, ever.

---

## 4. The application shell

| Element | Detail |
|---------|--------|
| Sidebar | collapsible, grouped with headings, an active item with a light background and a side bar, a counter badge on overdue tickets, on the right in RTL |
| Top bar | breadcrumbs, global search (`/`), organization switcher, notification counter, theme switch, language switch, user menu |
| Organization switcher | the companies available to the user plus "new company"; switching reloads the context and the data |
| Notification centre | a drawer from the end side, tabs (all, unread), items with an icon, a type and a relative time, and a "mark all as read" action |
| User menu | profile, settings, sessions, sign out |
| Global search | opened with `/` or `Ctrl+K`, results grouped by type, arrow-key navigation, no results means an EmptyState |
| Breadcrumbs | the page path, mirrored in RTL |
| Banner area | a fixed place for notices: limits exceeded, subscription ended, email unverified, maintenance |

---

## 5. Dashboard

| Area | Content |
|------|---------|
| Header | a greeting by name, a period filter (today, 7, 30, 90, custom) plus department and agent |
| KPIs | nine cards: total, open, in progress, pending, resolved, overdue, average first response, average resolution, CSAT — each card with a value, a trend (up or down) and a comparison with the previous period |
| Charts | tickets over time (line), by status (pie or donut), by priority (bars), by department (horizontal bars) |
| Panels | agent performance (a compact table), SLA compliance (a gauge), CSAT (a bar chart) |
| List | the latest active tickets (five rows) plus "closest to breaching SLA" |

**Permissions:** `reports.view` sees everything; `reports.view.own` sees only their own metrics with
personal charts. All the data comes from the database (PROC-06).

**States:** empty (a new company) is an EmptyState explaining the first step (add a department, add a
customer, create a ticket). Loading is a skeleton with the same shape. Error is an ErrorState plus
retry.

---

## 6. Tickets

### 6.1 The ticket list `/app/tickets`

| Area | Detail |
|------|--------|
| Top bar | search, a quick filter (state, priority, department, agent, SLA), "advanced filters", "my saved filters", a "new ticket" button |
| Table | number, subject, customer, department, agent, priority, state, SLA (a bar plus the remaining time), last update |
| Row actions | open, assign to me, a quick state change, a (…) menu |
| Bulk | multi-select then an action bar (assign, state, priority, department, export) |
| Columns | show and hide plus reset |
| Export | CSV (a job when large) |
| Mobile | cards: number, subject, state, SLA, last update |

**States:** empty (no tickets at all) is not the same as empty because of a filter ("no results for the
current filters" plus a clear button). Loading: row skeletons. Error: a message plus retry. No
permission: the 403 page.

### 6.2 Creating a ticket `/app/tickets/new`

Fields: subject, description (rich text), customer (a searchable select with quick create), department,
category, priority, attachments.
- The customer is mandatory, and the department defaults to the user's own department.
- File upload with progress and a size limit.
- A "create" button plus a "create and add a reply" button.
- On mobile: steps (details, more details, attachments) or one long form; the decision is one form with
  no steps (faster).

### 6.3 The ticket page `/app/tickets/:id`

```
+--------------------------------------------------------------+
| Header: #ACME-1042 . subject . [state] [priority] [SLA 2h15m] |
+-----------------------------------+--------------------------+
| Thread (messages and internal      | Sidebar                  |
|  notes)                            | Customer (compact card)  |
|  - an "internal note" divider in   | Agent / department / cat. |
|    a distinct colour               | Priority / state / due    |
|  - attachments under each message  | Quick actions            |
|  - a reply editor (public/internal)|                          |
|  - attachments on the reply        |                          |
+-----------------------------------+--------------------------+
| Tabs: conversation | activity | attachments | SLA            |
+--------------------------------------------------------------+
```

- **An internal note** has a light yellow background, a lock icon and an "internal" badge, and can
  never appear in any customer-facing view.
- **SLA** is a progress bar in a semantic colour (green, amber, red) plus the remaining time and the
  due time.
- **Activity** is a timeline: who did what and when (a relative time, absolute on hover).
- **Actions** assign to me, assign, transfer department, priority, state, resolve, close, reopen — only
  those allowed by the permission and the allowed transitions.
- **The editor** has two tabs: "reply to the customer" and "internal note", with a clear warning before
  sending a public reply.
- **Mobile:** the thread at full width, with actions in a fixed bottom bar plus a drawer for the
  details.

**States:** a closed ticket (a disabled editor plus a reopen button), a resolved ticket (a banner saying
"waiting for the customer to confirm"), a concurrent edit (409 becomes "refresh the page, someone edited
this ticket").

---

## 7. Customers

| Page | Route | Content | Actions |
|------|-------|---------|---------|
| Customer list | `/app/customers` | table: avatar, name, email, phone, type, state, ticket count, date added, plus search, filters and export | create, open, deactivate, export |
| Customer profile | `/app/customers/:id` | header: avatar, name, email, phone, state and buttons (edit, new ticket, conversation). Tabs: overview (a summary plus metrics), tickets, conversations, activity, internal notes | add a note, edit, deactivate |
| Create a customer | a drawer or a page | name, email, phone, company, type, state | save, or save and create a ticket |

**Detail:** internal notes live in their own tab with a clear marker that they are internal. Phone and
email are always LTR. A customer with 50 tickets does not break the page (pagination inside the tab).

---

## 8. Users, departments and roles

| Page | Route | Content | Actions |
|------|-------|---------|---------|
| Users | `/app/users` | table: avatar, name, email, role, department, state, last sign-in, date created | invite, add, edit, deactivate or reactivate, change role, assign a department, view activity |
| Invite a user | dialog | email, role, department (optional), an optional message | send, cancel, resend |
| Departments | `/app/departments` | cards or a table: name, description, manager, member count, open ticket count, state | create, edit, activate or deactivate, manage members |
| Department detail | `/app/departments/:id` | members, the department's tickets, settings | add or remove a member, assign a manager |
| Roles | `/app/roles` | the role list with the permission count and the user count | create a role, edit, delete or deactivate |
| The permission matrix | `/app/roles/:id` | a table of resources by actions, a toggle per cell, grouping by resource, search, "select all for a resource" | save, reset, compare with another role |

**Interface rules:** deactivating the last owner means the button is disabled with a tooltip explaining
why (not an error after clicking). Changing a role asks for confirmation. Editing a role's permissions
shows a warning that "the change applies immediately to N users".

---

## 9. Conversations

`/app/conversations` — a three-column layout on desktop:

| Column | Content |
|--------|---------|
| The conversation list | search, a filter (open, closed, unread), each item with a name, the last message, a time and an unread counter |
| The conversation | a header (customer name, state, actions), messages (bubbles, times, read state), a typing indicator, an editor with attachments |
| Details | the customer, the linked ticket, the agent, the notes |

**Mobile:** the list only, and tapping opens the conversation as a full page with a back button.
**States:** offline (a banner saying the connection dropped and retrying), a failed message (a marker
plus resend), a closed conversation (a disabled editor).

---

## 10. Knowledge base

| Page | Route | Content |
|------|-------|---------|
| Home | `/app/knowledge` | categories as cards, recent articles, search |
| Article management | `/app/knowledge/articles` | table: title, category, state per language, author, last updated |
| The article editor | `/app/knowledge/articles/:id/edit` | one tab per language (Arabic, English): title, summary, rich content, slug, category, tags, cover image, state per language, preview |
| Categories | `/app/knowledge/categories` | a category tree (parent and child) |
| Article view (portal) | `/portal/help/:slug` | the content plus "was this helpful?" plus related articles |

**A core interface rule:** each language has an independent publication state shown as a badge on the
tab, so "translated" is never confused with "published".

---

## 11. SLA

| Page | Route | Content |
|------|-------|---------|
| Policies | `/app/sla` | table: name, priority, first response, resolution, state, default? |
| Policy editor | `/app/sla/:id` | name, priority, targets in minutes (with a readable rendering such as "1 hour 30 minutes"), pause on pending, the working calendar (seven days, open and close per day), holidays (a list of dates), time zone |
| Breaches | `/app/sla/breaches` | the breach table with filters (type, period, department, agent) |

**Detail:** the working calendar is a weekly grid with open and close toggles per day, and time fields
that appear only on open days. Holidays are a list with a date picker. On save: a warning that the
change recalculates the open tickets.

---

## 12. Reports

| Page | Route | Content |
|------|-------|---------|
| Overview | `/app/reports` | the same metrics as the dashboard with wider filters |
| Ticket report | `/app/reports/tickets` | a detailed table plus export |
| Agent performance | `/app/reports/agents` | table: agent, assigned, resolved, average first response, average resolution, SLA compliance, rating |
| SLA compliance | `/app/reports/sla` | compliance percentages per priority and department, plus the breaches |
| Customers | `/app/reports/customers` | active customers, tickets per customer, average satisfaction |
| Departments | `/app/reports/departments` | the distribution of tickets and performance |

**Export:** one button opens a menu (CSV/XLSX/PDF) then requests a job, then a notification when it is
ready plus a link in "my exports" valid for 30 days.

---

## 13. Settings

| Tab | Route | Content |
|-----|-------|---------|
| Profile | `/app/settings/profile` | name, avatar, email, phone, language, theme, time zone |
| Security | `/app/settings/security` | change the password, active sessions (device, IP, last used) with revoke, sign-in history |
| Notifications | `/app/settings/notifications` | a table of events by channel (in-app, email), toggles, and "security notifications cannot be turned off" |
| Organization | `/app/settings/organization` | name, logo, description, email, phone, website, address, default language, time zone, working hours, ticket number prefix |
| Subscription | `/app/settings/billing` | the current plan, usage as progress bars, upgrade, downgrade or cancel, invoices |

**Detail:** the settings page uses horizontal tabs on desktop and a list on mobile. The logo edit has a
live preview. Any change to the language or theme applies immediately with no separate save.

---

## 14. Billing (inside the company)

| Page | Route | Content |
|------|-------|---------|
| Plans | `/app/settings/billing/plans` | four cards plus a comparison plus "current plan" |
| Subscription | `/app/settings/billing` | state, period, renewal, usage against the limits |
| Invoices | `/app/settings/billing/invoices` | a table plus PDF download |
| Payment (simulated) | a dialog | a clearly labelled simulation screen reading "test environment, no money is collected" |

---

## 15. Audit

`/app/settings/audit` — a table: time, user, operation, entity, details. Filters: action type, user,
period, entity. Opening a row shows a drawer with `before` and `after` as a diff in two colours. Export
is available. There is no edit or delete action at all.

---

## 16. The platform area (Super Admin)

| Page | Route | Content |
|------|-------|---------|
| Dashboard | `/admin-platform` | companies (all, active, suspended), users, active and trial subscriptions, MRR (labelled "estimated, simulated"), platform activity |
| Organizations | `/admin-platform/organizations` | a table plus search, a state filter, and opening the detail |
| Organization detail | `/admin-platform/organizations/:id` | the record, the subscription, usage, members, activity, suspend and reactivate |
| Plans | `/admin-platform/plans` | create and edit, limits, features, activate or deactivate |
| Settings | `/admin-platform/settings` | general, mail, default language, default theme, security policies, maintenance mode |
| Audit | `/admin-platform/audit` | every platform operation |

**Note on the design:** this document originally asked for the platform area to look visually different
(a dark sidebar with a colour distinction) so it could not be confused with the company workspace. The
implemented screens use the same design system as the rest of the product, on the project owner's
instruction that the platform screens keep the existing visual identity and are not redesigned.

---

## 17. The customer portal

| Page | Route | Content |
|------|-------|---------|
| Home | `/portal` | a greeting, my open tickets, a new ticket button, suggested articles |
| My tickets | `/portal/tickets` | a simple list: number, subject, state, last update |
| Ticket detail | `/portal/tickets/:id` | public messages only, reply, attachments, a simplified SLA state, a rating button on resolution |
| New ticket | `/portal/tickets/new` | subject, description, department (optional), attachments |
| Chat | `/portal/chat` | a live conversation with the team |
| Help centre | `/portal/help` | categories, search, articles |
| Rating | `/portal/rate/:token` | five stars plus an optional comment plus thanks |
| My profile | `/portal/profile` | name, email, phone, password |

**Strict rules:** the portal shows no internal note, no data about other customers, and nothing about
the team beyond the displayed name. The SLA is shown simply ("expected reply within an hour") rather
than with internal detail.

---

## 18. Global states (built once)

| State | Shape | Where |
|-------|-------|-------|
| Empty | an icon plus a title plus a description plus a primary action | every list and tab |
| Loading | a skeleton shaped like the final content | every list and card |
| Error | an understandable message plus `requestId` plus retry | every request |
| No permission | a 403 page with a message and a back button | every route |
| Not found | a 404 inside the application | detail pages |
| Offline | a banner at the top plus automatic retry | conversations and live tables |
| Plan limit reached | a banner plus disabled create buttons plus an upgrade link | at 100% |
| Subscription ended | a permanent banner plus read-only mode | the whole application |

---

## 19. Mobile — concrete rules

- Navigation: the sidebar becomes a drawer, opened with one button, closed by tapping outside it.
- Tables: cards, or horizontal scrolling with the first column pinned.
- Forms: one column, full-width buttons, and the right keyboard per field (`tel`, `email`, `numeric`).
- Detail pages: collapsible sections, with actions in a fixed bottom bar (safe area).
- Conversations: one page at a time.
- No page-level horizontal scrolling, ever (UI-17).
- Touch targets at least 44px, with at least 8px between adjacent buttons.

---

## 20. The page count

| Group | Count |
|-------|-------|
| Public | 7 |
| Authentication | 7 |
| Company application | 25 |
| Customer portal | 8 |
| Platform area | 6 |
| **Total** | **53 pages** (some are tabs inside one page) |
