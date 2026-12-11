# 03 — Database design and ERD

**Source:** PART 25 (the required tables and database rules), PART 8 (isolation), PART 12/14/16/20
(the rules the data enforces).
**Goal:** 55 tables, each with its keys, relations, deletion policy and indexes, ready to be moved
into `schema.prisma` in Phase 1 with no new decisions.

> **Corrected on 11 December 2026.** This document said 57 tables; the schema the migrations build
> holds **55 base tables**, and the count here is now the real one. See the change log at the end of
> the file for every correction made to match the implemented schema.

---

## 1. Conventions

| Item | Decision | Reason |
|------|----------|--------|
| Table and column names | `snake_case`, plural (`tickets`, `created_at`), with `@@map`/`@map` in Prisma | reading SQL directly is easier in reports and support |
| Primary key | `id uuid` — UUIDv7 (time-ordered) | globally unique, and it does not reveal the row count the way a sequence does |
| Foreign keys | `xxx_id uuid` with the same type as the reference | prevents type mistakes |
| Time | `created_at`, `updated_at` as `timestamptz`, stored in UTC | PART 4.5 forbids storing a translated date as text |
| Soft delete | `deleted_at timestamptz NULL` on the entities PART 25 forbids losing | recovery plus referential safety |
| State | a PostgreSQL `enum` (a Prisma enum), not free text | prevents stray values |
| Email | `citext` | prevents `Omar@x.com` and `omar@x.com` being two accounts |
| Money | `numeric(12,2)` plus `currency char(3)` | exact arithmetic without floating point error |
| Percentages | `numeric(5,2)` (0.00 to 100.00) | the same reason |
| Long content | `text` (not `varchar`) | no artificial limit |
| Flexible data | `jsonb` (settings, feature flags, snapshots) | flexibility without dead tables |
| Search | a generated `tsvector` column plus a GIN index | PART 24 |
| Human numbering | `ticket_number text`, unique inside the company | a readable number, with the UUID for linking |
| Composite keys | `@@unique([organization_id, ...])` | the constraint must be inside the company, not global |
| Indexing | every index on a company table starts with `organization_id` | every query is confined to the company |

---

## 2. The multi-tenancy column strategy

### 2.1 Classification

| Type | Tables | `organization_id` |
|------|--------|--------------------|
| **Platform tables (global)** | `platform_settings`, `subscription_plans`, `plan_features`, `permissions`, `users` | no |
| **Company tables (tenant)** | every operational table: customers, departments, tickets, messages, files, reports, audit, subscription, custom roles | mandatory, `NOT NULL` |
| **Shared tables with a reference** | `memberships`, `invitations`, `roles` | mandatory (the role lives inside a company) |
| **Tables tied to an entity** | `ticket_messages`, `ticket_activities`, `conversation_messages` | present even though it could be derived from the parent |

**Why repeat `organization_id` in child tables when the parent already has it?**
So a direct query on the child table is protected by itself, RLS stays simple, and the composite
index is useful. The repetition here is not denormalisation for speed; it is protection.

### 2.2 Composite constraints

Every unique constraint on a company entity must include the company:

| Entity | Constraint |
|--------|-----------|
| `departments` | `(organization_id, name)` unique |
| `customers` | `(organization_id, email)` unique when the email is present |
| `tickets` | `(organization_id, ticket_number)` unique |
| `ticket_categories` | `(organization_id, name)` unique |
| `ticket_tags` | `(organization_id, name)` unique |
| `sla_policies` | `(organization_id, priority)` unique (one policy per priority) |
| `knowledge_articles` | `(organization_id, slug)` unique |
| `knowledge_categories` | `(organization_id, slug)` unique |
| `roles` | `(organization_id, key)` unique — the default roles have a fixed `key` |
| `customer_satisfaction` | `(ticket_id)` unique — one rating per ticket |
| `saved_filters` | `(organization_id, user_id, name)` unique |

### 2.3 The core isolation relation

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ MEMBERSHIPS : "members"
    ORGANIZATIONS ||--|| ORGANIZATION_SETTINGS : "settings"
    ORGANIZATIONS ||--o{ ROLES : "custom roles"
    ORGANIZATIONS ||--o{ DEPARTMENTS : "departments"
    ORGANIZATIONS ||--o{ CUSTOMERS : "customers"
    ORGANIZATIONS ||--o{ TICKETS : "tickets"
    ORGANIZATIONS ||--o{ CONVERSATIONS : "conversations"
    ORGANIZATIONS ||--o{ SLA_POLICIES : "sla"
    ORGANIZATIONS ||--o{ KNOWLEDGE_ARTICLES : "kb"
    ORGANIZATIONS ||--o{ STORED_FILES : "files"
    ORGANIZATIONS ||--o{ AUDIT_LOGS : "audit"
    ORGANIZATIONS ||--o{ SUBSCRIPTIONS : "subscription"
    USERS ||--o{ MEMBERSHIPS : "belongs to"
    ROLES ||--o{ MEMBERSHIPS : "assigned"
    ROLES ||--o{ ROLE_PERMISSIONS : "grants"
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : "granted in"
```

Every relation above has exactly one path to the company: any row in any tenant table carries an
`organization_id` that reaches the same company. If two rows in the same relation disagree on
`organization_id`, that is a data error and must be prevented by a composite foreign key.

**A composite constraint that prevents crossing between companies:**

```sql
-- instead of a foreign key on id alone, a foreign key on (id, organization_id)
ALTER TABLE tickets
  ADD CONSTRAINT fk_tickets_customer
  FOREIGN KEY (customer_id, organization_id)
  REFERENCES customers (id, organization_id);

-- and a unique index on the two columns in the parent table
ALTER TABLE customers ADD CONSTRAINT uq_customers_id_org UNIQUE (id, organization_id);
```

This is stronger than a check in code: the database itself cannot tie a ticket to a customer from
another company.

---

## 3. ERD — the full diagram

Split into five parts so it can be read. The first part is about isolation; the rest are the domains.

### 3.1 Identity and permissions

```mermaid
erDiagram
    USERS ||--o{ MEMBERSHIPS : has
    USERS ||--o{ USER_SESSIONS : owns
    USERS ||--o{ PASSWORD_RESET_TOKENS : requests
    USERS ||--o{ EMAIL_VERIFICATION_TOKENS : verifies
    USERS ||--o{ NOTIFICATION_PREFERENCES : configures
    USERS ||--o{ NOTIFICATIONS : receives
    MEMBERSHIPS }o--|| ROLES : holds
    MEMBERSHIPS ||--o{ MEMBERSHIP_DEPARTMENTS : "assigned to"
    DEPARTMENTS ||--o{ MEMBERSHIP_DEPARTMENTS : includes
    ROLES ||--o{ ROLE_PERMISSIONS : grants
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : "in"
    ORGANIZATIONS ||--o{ INVITATIONS : sends
    USERS ||--o{ AUDIT_LOGS : performs
```

### 3.2 Support: tickets

```mermaid
erDiagram
    TICKETS ||--o{ TICKET_MESSAGES : contains
    TICKETS ||--o{ TICKET_ATTACHMENTS : has
    TICKETS ||--o{ TICKET_ACTIVITIES : logs
    TICKETS }o--|| CUSTOMERS : "raised by"
    TICKETS }o--|| DEPARTMENTS : routed
    TICKETS }o--|| TICKET_CATEGORIES : classified
    TICKETS }o--|| MEMBERSHIPS : "assigned to"
    TICKETS ||--o{ TICKET_TAG_LINKS : tagged
    TICKET_TAGS ||--o{ TICKET_TAG_LINKS : "used in"
    TICKETS ||--|| SLA_TRACKING : tracked
    TICKETS ||--o{ SLA_BREACHES : breaches
    TICKETS ||--|| CUSTOMER_SATISFACTION : rated
    TICKETS ||--o{ CONVERSATIONS : "linked chat"
    CUSTOMERS ||--o{ CUSTOMER_NOTES : notes
    CUSTOMERS ||--o{ TICKETS : raises
```

### 3.3 Conversations and files

```mermaid
erDiagram
    CONVERSATIONS ||--o{ CONVERSATION_PARTICIPANTS : includes
    CONVERSATIONS ||--o{ CONVERSATION_MESSAGES : contains
    CONVERSATIONS ||--o{ CONVERSATION_READ_STATES : "read state"
    CONVERSATION_MESSAGES ||--o{ MESSAGE_ATTACHMENTS : carries
    TICKET_MESSAGES ||--o{ TICKET_ATTACHMENTS : carries
    STORED_FILES ||--o{ TICKET_ATTACHMENTS : "stored as"
    STORED_FILES ||--o{ MESSAGE_ATTACHMENTS : "stored as"
    STORED_FILES ||--o{ KNOWLEDGE_ARTICLES : "cover image"
    STORED_FILES }o--|| ORGANIZATIONS : isolated
    CONVERSATION_PARTICIPANTS }o--|| USERS : "staff member"
    CONVERSATION_PARTICIPANTS }o--|| CUSTOMERS : "customer"
```

### 3.4 SLA and knowledge base

```mermaid
erDiagram
    SLA_POLICIES ||--o{ BUSINESS_HOURS : "calendar"
    SLA_POLICIES ||--o{ HOLIDAYS : "exceptions"
    SLA_POLICIES ||--o{ SLA_TRACKING : "applies to"
    SLA_POLICIES ||--o{ SLA_BREACHES : "measured by"
    KNOWLEDGE_CATEGORIES ||--o{ KNOWLEDGE_ARTICLES : groups
    KNOWLEDGE_CATEGORIES ||--o{ KNOWLEDGE_CATEGORIES : "sub category"
    KNOWLEDGE_ARTICLES ||--o{ ARTICLE_TRANSLATIONS : translated
    KNOWLEDGE_ARTICLES ||--o{ ARTICLE_FEEDBACK : rated
    KNOWLEDGE_ARTICLES ||--o{ KNOWLEDGE_ARTICLE_TAGS : tagged
    KNOWLEDGE_TAGS ||--o{ KNOWLEDGE_ARTICLE_TAGS : "used in"
```

### 3.5 Platform, billing and auditing

```mermaid
erDiagram
    SUBSCRIPTION_PLANS ||--o{ PLAN_FEATURES : defines
    SUBSCRIPTION_PLANS ||--o{ SUBSCRIPTIONS : "sold as"
    ORGANIZATIONS ||--o{ SUBSCRIPTIONS : subscribes
    SUBSCRIPTIONS ||--o{ SUBSCRIPTION_EVENTS : history
    SUBSCRIPTIONS ||--o{ INVOICES : bills
    INVOICES ||--o{ INVOICE_LINE_ITEMS : contains
    INVOICES ||--o{ PAYMENT_TRANSACTIONS : "paid by"
    ORGANIZATIONS ||--o{ REPORT_EXPORTS : exports
    ORGANIZATIONS ||--o{ OUTBOX_EVENTS : emits
    USERS ||--o{ SAVED_FILTERS : saves
    PLATFORM_SETTINGS ||--|| ORGANIZATIONS : "applies globally"
```

---

## 4. Full table design

**Reading a table row:** "core fields" are the distinguishing columns; every table also has `id`,
`created_at` and `updated_at`. `deleted_at` is listed explicitly on the tables that carry a soft
delete.

### 4.1 Platform — 9 tables

| Table | Core fields | Keys and constraints | Indexes | Relations and deletion policy | Retention |
|-------|-------------|----------------------|---------|-------------------------------|-----------|
| `platform_settings` | `default_locale`, `default_theme`, `security_policy jsonb`, `mail_settings jsonb`, `maintenance_mode`, `maintenance_message`, `updated_by` | one row: `unique(singleton) = true` | — | `updated_by → users` SET NULL | permanent, audited |
| `organizations` | `name`, `slug`, `status`, `owner_user_id`, `suspended_at`, `suspended_reason`, `archived_at`, `deleted_at`, `is_test` | `unique(slug)` | `(status)`, `(created_at)`, `(is_test)` | `owner_user_id → users` RESTRICT. Deletion: never — archive only | permanent |
| `subscription_plans` | `key`, `name`, `description`, `monthly_price`, `annual_price`, `currency`, `max_users`, `max_customers`, `max_tickets_per_month`, `storage_limit_mb`, `is_active`, `sort_order` | `unique(key)` | `(is_active, sort_order)` | deactivated with `is_active`, never deleted (subscriptions reference it) | permanent |
| `plan_features` | `plan_id`, `feature_key`, `is_enabled`, `limit_value` | `unique(plan_id, feature_key)` | `(feature_key)` | `plan_id → subscription_plans` CASCADE | permanent |
| `subscriptions` | `organization_id`, `plan_id`, `status`, `billing_cycle`, `started_at`, `current_period_start`, `current_period_end`, `trial_ends_at`, `canceled_at`, `cancel_at_period_end`, `seats`, `created_by` | partial constraint: one active or trial subscription per company, `unique(organization_id) where status in ('trial','active')` | `(organization_id, status)`, `(status, current_period_end)` | `organization_id → organizations` RESTRICT, `plan_id` RESTRICT | permanent (financial history) |
| `subscription_events` | `subscription_id`, `organization_id`, `event_type`, `from_status`, `to_status`, `from_plan_id`, `to_plan_id`, `actor_user_id`, `metadata jsonb` | — | `(subscription_id, created_at)`, `(organization_id, created_at)` | CASCADE from the subscription | permanent, append-only |
| `invoices` | `organization_id`, `subscription_id`, `number`, `status`, `currency`, `subtotal`, `tax`, `total`, `issued_at`, `due_at`, `paid_at`, `period_start`, `period_end`, `pdf_file_id` | `unique(number)` | `(organization_id, status, issued_at desc)` | `subscription_id` RESTRICT, `pdf_file_id → stored_files` SET NULL (written by `GET /billing/invoices/:id/pdf`, with the file in `stored_files` under `entity_type = 'invoice'`) | 7 years |
| `invoice_line_items` | `invoice_id`, `description`, `quantity`, `unit_price`, `amount`, `plan_id`, `period_start`, `period_end` | — | `(invoice_id)` | `invoice_id` CASCADE | 7 years |
| `usage_notices` | `organization_id`, `limit_kind`, `level`, `period_start`, `used`, `limit`, `percent`, `notified_at`, `email_sent_at`, `email_error` | `unique(organization_id, limit_kind, level, period_start)` — this key is what prevents duplicates | `(organization_id, notified_at)` | `organization_id → organizations` CASCADE | permanent (a record of notices) |
| `payment_transactions` | `organization_id`, `invoice_id`, `provider`, `provider_ref`, `status`, `amount`, `currency`, `idempotency_key`, `raw_payload jsonb`, `processed_at` | `unique(provider, provider_ref)`, `unique(idempotency_key)` | `(invoice_id)`, `(organization_id, status)` | `invoice_id` RESTRICT | 7 years |

### 4.2 Identity and permissions — 9 tables

| Table | Core fields | Keys and constraints | Indexes | Relations and deletion policy | Retention |
|-------|-------------|----------------------|---------|-------------------------------|-----------|
| `users` | `email citext`, `email_verified_at`, `password_hash`, `full_name`, `avatar_file_id`, `phone`, `locale`, `theme`, `timezone`, `status`, `is_platform_admin`, `last_login_at`, `failed_login_count`, `locked_until`, `deleted_at` | `unique(email)` | `(status)`, `(is_platform_admin)`, `(deleted_at)` | `avatar_file_id` SET NULL. Deletion: soft only. A final deletion is administrative with anonymisation | permanent (name and financial data are kept) |
| `memberships` | `organization_id`, `user_id`, `role_id`, `status`, `joined_at`, `invited_by`, `deleted_at` | `unique(organization_id, user_id) where deleted_at is null` | `(user_id)`, `(organization_id, role_id)`, `(organization_id, status)` | CASCADE from the company (never happens in practice), RESTRICT from the user. Deletion: soft, which means removal from the company | permanent |
| `invitations` | `organization_id`, `email citext`, `role_id`, `department_id`, `token_hash`, `invited_by`, `expires_at`, `accepted_at`, `revoked_at`, `status` | `unique(token_hash)`, partial `unique(organization_id, email) where status='pending'` | `(organization_id, status)`, `(email)` | CASCADE from the company | 90 days after expiry |
| `roles` | `organization_id` (NULL means a system template), `key`, `name`, `description`, `is_system`, `is_editable`, `created_by` | `unique(organization_id, key)` | `(organization_id)` | CASCADE from the company. System roles are never deleted, only deactivated | permanent |
| `permissions` | `key`, `resource`, `action`, `description`, `is_platform_only` | `unique(key)` | `(resource)` | a global catalogue managed by code and migrations, never deleted at runtime | permanent |
| `role_permissions` | `role_id`, `permission_id`, `granted_by`, `granted_at` | `unique(role_id, permission_id)` | `(permission_id)` | CASCADE from the role and from the permission | permanent |
| `user_sessions` | `user_id`, `organization_id`, `refresh_token_hash`, `family_id`, `device_label`, `ip`, `user_agent`, `last_used_at`, `expires_at`, `revoked_at`, `revoked_reason` | `unique(refresh_token_hash)` | `(user_id, revoked_at)`, `(family_id)`, `(expires_at)` | CASCADE from the user | deleted 30 days after expiry |
| `password_reset_tokens` | `user_id`, `token_hash`, `expires_at`, `used_at`, `requested_ip` | `unique(token_hash)` | `(user_id, expires_at)` | CASCADE | 7 days |
| `email_verification_tokens` | `user_id`, `email`, `token_hash`, `expires_at`, `used_at` | `unique(token_hash)` | `(user_id)` | CASCADE | 7 days |

### 4.3 Organization — 5 tables

| Table | Core fields | Keys and constraints | Indexes | Relations and deletion policy | Retention |
|-------|-------------|----------------------|---------|-------------------------------|-----------|
| `organization_settings` | `organization_id`, `company_name`, `logo_file_id`, `description`, `contact_email`, `contact_phone`, `website`, `address`, `default_locale`, `timezone`, `working_hours jsonb`, `brand_color`, `ticket_number_prefix`, `sla_pause_on_pending`, `allow_customer_signup`, `updated_by` | `unique(organization_id)` | — | CASCADE from the company, `logo_file_id` SET NULL | permanent |
| `departments` | `organization_id`, `name`, `description`, `manager_membership_id`, `status`, `created_by`, `deleted_at` | `unique(organization_id, name) where deleted_at is null` | `(organization_id, status)` | `manager_membership_id → memberships` SET NULL. Deletion: soft, and refused while the department has open tickets | permanent |
| `membership_departments` | `organization_id`, `department_id`, `membership_id`, `is_lead` | `unique(department_id, membership_id)` | `(membership_id)` | CASCADE from the department and from the membership | permanent |
| `business_hours` | `organization_id`, `sla_policy_id`, `name`, `timezone`, `weekly_schedule jsonb`, `is_default` | `unique(sla_policy_id, name)` | `(organization_id)` | CASCADE from the policy | permanent |
| `holidays` | `organization_id`, `sla_policy_id`, `date`, `name`, `is_recurring_annual` | `unique(sla_policy_id, date)` | `(organization_id, date)` | CASCADE from the policy | permanent |

> **The table that links a member to departments is `membership_departments`** (corrected on
> 11 December 2026; the design called it `department_members`). It supports more than one department
> per member, with `unique(membership_id, department_id)`, an index on both columns, and cascade
> deletion when either the member or the department goes.

**The shape of `weekly_schedule`:**

```json
{
  "sun": { "closed": false, "ranges": [["09:00","17:00"]] },
  "mon": { "closed": false, "ranges": [["09:00","17:00"]] },
  "fri": { "closed": true,  "ranges": [] },
  "sat": { "closed": false, "ranges": [["10:00","14:00"]] }
}
```

A JSONB column rather than `json` so it can be queried when needed, and not a separate table per day
so the row count does not grow for no reason.

### 4.4 Customers (CRM) — 2 tables

| Table | Core fields | Keys and constraints | Indexes | Relations and deletion policy | Retention |
|-------|-------------|----------------------|---------|-------------------------------|-----------|
| `customers` | `organization_id`, `full_name`, `email citext`, `phone`, `company_name`, `avatar_file_id`, `type`, `status`, `user_id` (the portal account, optional), `created_by`, `deleted_at` | `unique(organization_id, email) where email is not null and deleted_at is null` | `(organization_id, status)`, a GIN trigram index on `full_name`, `(user_id)` | `user_id → users` SET NULL. Deletion: soft | permanent |
| `customer_notes` | `organization_id`, `customer_id`, `author_membership_id`, `body`, `is_pinned`, `deleted_at` | — | `(customer_id, created_at desc)` | CASCADE from the customer, `author_membership_id` SET NULL | permanent |

### 4.5 Support — 7 tables

| Table | Core fields | Keys and constraints | Indexes | Relations and deletion policy | Retention |
|-------|-------------|----------------------|---------|-------------------------------|-----------|
| `tickets` | `organization_id`, `ticket_number`, `subject`, `description`, `customer_id`, `department_id`, `category_id`, `assigned_membership_id`, `created_by_membership_id`, `created_by_customer_id`, `priority`, `status`, `source`, `sla_policy_id`, `due_at`, `first_response_at`, `resolved_at`, `closed_at`, `reopen_count`, `last_activity_at`, `customer_last_read_at`, `version`, `deleted_at` | `unique(organization_id, ticket_number)`, composite foreign key `(customer_id, organization_id)` | `(organization_id, status, last_activity_at desc)`, `(organization_id, assigned_membership_id, status)`, `(organization_id, priority, due_at)`, `(organization_id, department_id)`, `(customer_id)`, a GIN index on `to_tsvector(subject || ' ' || description)` | `customer_id` RESTRICT, `department_id` SET NULL, `assigned_membership_id` SET NULL, `category_id` SET NULL. Deletion: soft plus archiving | permanent — a final delete is forbidden |
| `ticket_messages` | `organization_id`, `ticket_id`, `author_type`, `author_membership_id`, `author_customer_id`, `message_type`, `body`, `body_html`, `is_internal`, `edited_at`, `deleted_at` | — | `(ticket_id, created_at)`, `(organization_id, is_internal)` | CASCADE from the ticket, `author_membership_id` SET NULL | permanent |
| `ticket_attachments` | `organization_id`, `ticket_id`, `ticket_message_id`, `file_id`, `created_by_membership_id` | `unique(ticket_id, file_id)` | `(ticket_message_id)`, `(file_id)` | CASCADE from the ticket and the message, `file_id` RESTRICT | permanent |
| `ticket_activities` | `organization_id`, `ticket_id`, `actor_membership_id`, `actor_customer_id`, `action`, `field`, `from_value`, `to_value`, `metadata jsonb` | — | `(ticket_id, created_at desc)`, `(organization_id, action, created_at desc)` | CASCADE from the ticket | permanent — append-only |
| `ticket_categories` | `organization_id`, `name`, `description`, `is_active`, `sort_order`, `deleted_at` | `unique(organization_id, name) where deleted_at is null` | `(organization_id, is_active)` | RESTRICT from tickets (deactivated instead of deleted) | permanent |
| `ticket_tags` | `organization_id`, `name`, `color` | `unique(organization_id, name)` | `(organization_id)` | CASCADE to the links | permanent |
| `ticket_tag_links` | `organization_id`, `ticket_id`, `tag_id` | `unique(ticket_id, tag_id)` | `(tag_id)` | CASCADE from the ticket and the tag | permanent |

**Ticket design notes:**

- `ticket_number` is display text (`ACME-1042`), and the sequence is generated inside the
  transaction with a lock on the company counter row, not with `MAX() + 1` (which breaks under
  concurrency).
- `version` is for optimistic locking: with two simultaneous edits on the same ticket, the second is
  refused with 409 instead of silently overwriting the first.
- `last_activity_at` is a separate column from `updated_at` because messages update it too, and it is
  what the list and the ordering read.
- `customer_last_read_at` (addition D-10): the last time the customer opened the ticket in the
  portal, which is how the "new" marker in the portal ticket list is calculated. Empty means the
  customer has not opened it since creation, so the ticket counts as new as soon as the team replies.
- `is_internal` lives on the message rather than in a separate table: the same structure, with
  mandatory filtering in the repository for every query that can reach a customer.

### 4.6 Communication — 5 tables

| Table | Core fields | Keys and constraints | Indexes | Relations and deletion policy | Retention |
|-------|-------------|----------------------|---------|-------------------------------|-----------|
| `conversations` | `organization_id`, `subject`, `ticket_id`, `customer_id`, `status`, `channel`, `assigned_membership_id`, `last_message_at`, `created_by_membership_id`, `closed_at` | — | `(organization_id, status, last_message_at desc)`, `(customer_id)`, `(ticket_id)` | `ticket_id` SET NULL, `customer_id` RESTRICT. Deletion: archiving | permanent |
| `conversation_participants` | `organization_id`, `conversation_id`, `participant_type`, `membership_id`, `customer_id`, `joined_at`, `left_at` | two partial constraints: `unique(conversation_id, membership_id)` and `unique(conversation_id, customer_id)` | `(membership_id)`, `(customer_id)` | CASCADE from the conversation | permanent |
| `conversation_messages` | `organization_id`, `conversation_id`, `sender_type`, `sender_membership_id`, `sender_customer_id`, `body`, `message_type`, `client_message_id`, `edited_at`, `deleted_at` | `unique(conversation_id, client_message_id)` — prevents duplicates | `(conversation_id, created_at)`, `(organization_id, created_at desc)` | CASCADE from the conversation | permanent |
| `conversation_read_states` | `organization_id`, `conversation_id`, `user_id`, `last_read_message_id`, `unread_count`, `updated_at` | `unique(conversation_id, user_id)` | `(user_id, unread_count)` | CASCADE | permanent |
| `message_attachments` | `organization_id`, `conversation_message_id`, `file_id` | `unique(conversation_message_id, file_id)` | `(file_id)` | CASCADE from the message, `file_id` RESTRICT | permanent |

### 4.7 SLA — 3 tables

| Table | Core fields | Keys and constraints | Indexes | Relations and deletion policy | Retention |
|-------|-------------|----------------------|---------|-------------------------------|-----------|
| `sla_policies` | `organization_id`, `name`, `priority`, `first_response_minutes`, `resolution_minutes`, `pause_on_pending`, `is_active`, `is_default` | `unique(organization_id, priority)` | `(organization_id, is_active)` | RESTRICT from tickets (deactivated instead of deleted) | permanent |
| `sla_tracking` | `organization_id`, `ticket_id`, `sla_policy_id`, `first_response_due_at`, `resolution_due_at`, `first_response_at`, `resolved_at`, `paused_at`, `total_paused_seconds`, `state`, `next_check_at`, `updated_at` | `unique(ticket_id)` | `(organization_id, state, next_check_at)`, `(organization_id, resolution_due_at)` | CASCADE from the ticket, RESTRICT from the policy | permanent |
| `sla_breaches` | `organization_id`, `ticket_id`, `sla_tracking_id`, `breach_type`, `due_at`, `breached_at`, `minutes_over`, `detected_by` | `unique(ticket_id, breach_type)` | `(organization_id, breached_at desc)` | CASCADE from the ticket | permanent |

**The default policy is created with the organization.** Every new organization receives a `Default`
policy on the `normal` priority (first response 240 minutes, which is four business hours; resolution
1440 minutes, which is 24 business hours; `pause_on_pending=true`) inside the same transaction that
creates the organization in `POST /auth/register`, so no organization exists without a policy. Older
organizations were covered by migration `20261211020000_default_sla_policy_backfill`, which inserts a
policy for any organization with none on `normal`; the migration is idempotent (running it again
inserts zero rows).

**Why is `sla_tracking` a separate table?** Because the remaining time is read in every ticket list
and every report. Calculated live from the policy and the calendar, every row in the list would need
its own evaluation. The computed columns are stored and updated when the state or the priority
changes, and the worker refreshes them periodically.

### 4.8 Knowledge base — 6 tables

> **Implemented** in migration `20261211010000_knowledge_base`: the six tables exist, all of them
> carry RLS (`organization_id = current_setting('app.organization_id')`) and are registered in
> `tenant-models.ts`. `article_translations.search_vector` is a generated column using
> `to_tsvector('simple', …)` with a GIN index, and the unique slug on articles is partial
> (`where deleted_at is null`) so the slug is freed after a soft delete. Since the unique slug in
> `article_translations` cannot be partial (it applies to a row in another table), a soft delete
> renames the article slug and every language slug to `<slug>-deleted-<8 characters of the id>`, so
> the original name is freed and the historical rows stay.

| Table | Core fields | Keys and constraints | Indexes | Relations and deletion policy | Retention |
|-------|-------------|----------------------|---------|-------------------------------|-----------|
| `knowledge_categories` | `organization_id`, `parent_id`, `name`, `slug`, `description`, `sort_order`, `is_active` | `unique(organization_id, slug)` | `(organization_id, parent_id)` | `parent_id` SET NULL (cycles prevented by a check in the service) | permanent |
| `knowledge_articles` | `organization_id`, `category_id`, `author_membership_id`, `slug`, `cover_file_id`, `status`, `default_locale`, `published_at`, `view_count`, `deleted_at` | `unique(organization_id, slug) where deleted_at is null` | `(organization_id, status, published_at desc)`, `(category_id)` | `category_id` SET NULL, `cover_file_id` SET NULL | permanent |
| `article_translations` | `organization_id`, `article_id`, `locale`, `title`, `slug`, `summary`, `content`, `status`, `published_at`, `seo_title`, `seo_description`, `search_vector tsvector` | `unique(article_id, locale)`, `unique(organization_id, locale, slug)` | GIN on `search_vector` | CASCADE from the article | permanent |
| `article_feedback` | `organization_id`, `article_id`, `translation_id`, `user_id`, `is_helpful`, `comment` | — | `(article_id, created_at desc)` | CASCADE from the article, `user_id` SET NULL | 2 years |
| `knowledge_tags` | `organization_id`, `name` | `unique(organization_id, name)` | — | CASCADE to the links | permanent |
| `knowledge_article_tags` | `organization_id`, `article_id`, `tag_id` | `unique(article_id, tag_id)` | `(tag_id)` | CASCADE | permanent |

**State per language:** `article_translations.status` is the real source of publication.
`knowledge_articles.status` is an overall state (a whole archive). The requirement says explicitly
that the Arabic version and the English version each have an independent state, and this design
achieves that without two tables.

### 4.9 Notifications, analytics, auditing and files — 8 tables

| Table | Core fields | Keys and constraints | Indexes | Relations and deletion policy | Retention |
|-------|-------------|----------------------|---------|-------------------------------|-----------|
| `notifications` | `organization_id`, `recipient_user_id`, `type`, `title_key`, `body_params jsonb`, `entity_type`, `entity_id`, `read_at`, `expires_at` | — | `(recipient_user_id, read_at, created_at desc)`, `(organization_id, created_at desc)` | CASCADE from the user | 90 days |
| `notification_preferences` | `user_id`, `organization_id`, `event_type`, `in_app`, `email` | `unique(user_id, organization_id, event_type)` | `(organization_id)` | CASCADE | permanent |
| `notification_deliveries` | `notification_id`, `channel`, `status`, `attempts`, `last_error`, `sent_at`, `job_id` | `unique(notification_id, channel)` | `(status, attempts)` | CASCADE from the notification | 30 days |
| `customer_satisfaction` | `organization_id`, `ticket_id`, `customer_id`, `rating smallint`, `comment`, `submitted_at`, `request_token_hash`, `request_sent_at`, `request_expires_at`, `hidden_at`, `hidden_by_user_id` | `unique(ticket_id)`, `unique(request_token_hash)`, `CHECK (rating IS NULL OR rating between 1 and 5)` — the row is created on `resolved` and the rating is written later, so `NULL` means "not rated yet" | `(organization_id, submitted_at desc)` | CASCADE from the ticket | permanent |
| `report_exports` | `organization_id`, `requested_by`, `report_type`, `format`, `filters jsonb`, `status`, `file_id`, `row_count`, `error`, `expires_at` | — | `(organization_id, created_at desc)`, `(status)` | `file_id` SET NULL | 30 days (the file itself) |
| `audit_logs` | `organization_id`, `actor_user_id`, `actor_type`, `action`, `entity_type`, `entity_id`, `before jsonb`, `after jsonb`, `ip`, `user_agent`, `request_id` | — | `(organization_id, created_at desc)`, `(entity_type, entity_id)`, `(actor_user_id, created_at desc)` | `actor_user_id` SET NULL (the record stays). UPDATE and DELETE forbidden to the application | 2 years (or the company's policy) |
| `platform_audit_logs` | `actor_user_id`, `action`, `entity_type`, `entity_id`, `before jsonb`, `after jsonb`, `ip`, `request_id`, `created_at` | — (not a company table) | `(created_at desc)`, `(entity_type, entity_id)`, `(actor_user_id, created_at desc)` | `actor_user_id` SET NULL. UPDATE and DELETE forbidden to the application | 2 years |
| `stored_files` | `organization_id`, `owner_user_id`, `storage_driver`, `storage_key`, `original_name`, `mime_type`, `size_bytes`, `checksum_sha256`, `visibility`, `scan_status`, `status`, `entity_type`, `entity_id`, `deleted_at` | `unique(storage_key)` | `(organization_id, created_at desc)`, `(entity_type, entity_id)`, `(status)` | `owner_user_id` SET NULL. Deletion: soft, then the bytes are removed after 30 days | metadata permanent |
| `file_scan_results` | `file_id`, `provider`, `status`, `threat_name`, `scanned_at`, `raw jsonb` | `unique(file_id, provider)` | `(status)` | CASCADE from the file | 1 year |

### 4.9.1 Implementation state

> **Implemented** in migration `20261211030000_billing`: the seven tables exist
> (`subscription_plans`, `plan_features`, `subscriptions`, `subscription_events`, `invoices`,
> `invoice_line_items`, `payment_transactions`), and the five that carry `organization_id` have RLS
> and are registered in `tenant-models.ts`. An addition to this document: `invoice_line_items` also
> took `organization_id` (like `message_attachments`) so the policy sits on the column itself rather
> than on a subquery against the invoice. Invoice numbers are generated from `invoice_number_seq`
> (migration `20261211040000_invoice_number_seq`) because counting rows collided on `unique(number)`
> between two organizations. The default plans are written by the seed (four plans:
> starter/growth/scale/enterprise), and those are platform rows, not demo data.

> **Implemented** in migration `20261211050000_usage_notices` (fully additive; no existing table was
> changed or renamed): `usage_notices` is the "already notified" marker per limit, per level and per
> period, and the existing `notifications` table is what shows the notice. `level` is text rather
> than an enum on purpose: the levels (`warning`/`critical`/`exceeded`) come from `usage-state.ts`
> and the API decides them, so adding a fourth level needs no migration.

> **Implemented** in migration `20261211070000_audit_logs` (fully additive): `audit_logs` exists with
> the same columns and indexes, carries RLS like the other company tables, and is registered in
> `tenant-models.ts`. The only difference from the design is that `actor_type` is text with a
> `CHECK ('user','system')` rather than an enum, because the value is set from code and does not need
> a database type. The privilege on the table for `nexadesk_app` is `SELECT, INSERT` only: no
> `UPDATE` and no `DELETE`, so rule T-20 is kept by a grant rather than by code discipline.

### 4.10 Supporting tables — 3 tables

| Table | Core fields | Keys and constraints | Indexes | Relations and deletion policy | Retention |
|-------|-------------|----------------------|---------|-------------------------------|-----------|
| `saved_filters` | `organization_id`, `user_id`, `name`, `resource`, `query jsonb`, `is_shared` | `unique(organization_id, user_id, name)` | `(organization_id, resource)` | CASCADE from the user | permanent |
| `idempotency_keys` | `scope`, `key`, `organization_id`, `user_id`, `request_hash`, `response_status`, `response_body jsonb`, `expires_at` | `unique(scope, key)` | `(expires_at)` | no relations (periodic cleanup) | 24 hours |
| `outbox_events` | `organization_id`, `event_type`, `aggregate_type`, `aggregate_id`, `payload jsonb`, `status`, `attempts`, `available_at`, `dispatched_at` | — | `(status, available_at)` | — | 7 days after dispatch |

---

## 5. Deletion policy per relation

A general rule: **CASCADE for dependent data with no independent value, RESTRICT for anything that
represents a record or a history, SET NULL for an optional link.**

| Relation | Policy | Reason |
|----------|--------|--------|
| `organizations → memberships` | CASCADE (in theory) / in practice deletion is forbidden | a company is archived, never deleted |
| `organizations → tickets` | RESTRICT | tickets are not deleted by deleting a company |
| `users → memberships` | RESTRICT | a user is deactivated, not deleted |
| `roles → memberships` | RESTRICT | a role in use cannot be deleted |
| `roles → role_permissions` | CASCADE | permissions are part of the role |
| `tickets → ticket_messages` | CASCADE | a message has no meaning without a ticket (and deleting a ticket for real is administrative) |
| `tickets → ticket_activities` | CASCADE | the same reason |
| `tickets → ticket_attachments` | CASCADE | the link only; the file itself is RESTRICT |
| `tickets → sla_tracking` | CASCADE | one tracking row per ticket |
| `tickets → customer_satisfaction` | CASCADE | the rating belongs to the ticket |
| `conversations → conversation_messages` | CASCADE | the same logic as tickets |
| `stored_files` referenced from any table | RESTRICT | a file used in a message cannot be deleted |
| `departments → tickets` | SET NULL | the ticket survives the department being removed |
| `memberships → tickets.assigned` | SET NULL | an assignment becomes empty rather than being deleted |
| `sla_policies → tickets` | RESTRICT | the policy is deactivated, not deleted |
| `subscription_plans → subscriptions` | RESTRICT | the plan is deactivated, not deleted |

> **The actual state of `platform_settings` (11 December 2026):** the table came from the init
> migration, and migration `20261211140000_platform_settings_fields` added the fields missing from
> the design: `security_policy jsonb` (minimum security: password length, attempt count, lock
> duration, idle duration), `mail_settings jsonb` (sender name, sender address, reply-to), and
> `updated_by` with a foreign key to `users` on `SET NULL`. The column is named `maintenance_note`
> rather than `maintenance_message` as in the design; the name was left alone because renaming it
> broke an older migration.

> **Implemented** in migration `20261211080000_platform_audit_logs` (fully additive):
> `platform_audit_logs` records what platform administration did across organizations
> (`organization.suspended`, `organization.reactivated`, `plan.created`, `plan.updated`). It has no
> `organization_id` because it covers changes that belong to no single company, such as plan limits.
> Its policy is `app.platform_admin = 'on'` only, that GUC is set nowhere except
> `PlatformPrismaService.withPlatform`, and the privilege is `SELECT, INSERT` only — append-only like
> the company log.

**`organizations.is_test` (11 December 2026):** a `boolean not null default false` column plus an
`(is_test)` index. Companies created by automated tests or by the e2e seeds are marked `true`, and
the screens and metrics exclude them by default. The backfill in the migration marked only companies
whose owner email is on `@example.test` or `@example.com`; any real company stays `false`. The column
affects neither RLS nor plan limits — only display and reports.

**The no-hard-delete rule:** no path in the application runs `DELETE` on `organizations`, `users` or
`tickets`. A real deletion happens through a documented administrative script after exporting the
data, and is recorded in `audit_logs` as `admin_purge`.
**Since 11 December 2026 that rule is kept by a grant, not only by code:** migration
`20261211101000_no_hard_delete` withdraws `DELETE` on the three tables from `nexadesk_app`, so a
`delete` written in code later is refused by the database, and the test
`test/append-only.e2e-spec.ts` checks the privileges. Migration `20261211230000_append_only_trigger`
adds a trigger that refuses UPDATE, DELETE and TRUNCATE on both audit trails for every caller,
whatever the runtime role is called.

---

## 6. Data retention policy

| Data | Duration | After that |
|------|----------|------------|
| Tickets, their messages and activity | permanent | archived only, never deleted |
| Customers and their notes | permanent | soft delete on request |
| Conversations and their messages | 2 years from the last message | archived |
| Audit logs | 2 years (default, adjustable per company) | exported, then deleted |
| Sessions (used) | 30 days after expiry | deleted |
| Reset and verification tokens | 7 days | deleted |
| Notifications | 90 days | deleted |
| `notification_deliveries` | 30 days | deleted |
| Exported report files | 30 days | the file and its bytes deleted |
| Bytes of softly deleted files | 30 days | physically removed from storage |
| `idempotency_keys` | 24 hours | deleted |
| `outbox_events` | 7 days | deleted |
| Invoices and payments | 7 years | never deleted |
| Security evidence (sign-in attempts) | 1 year | aggregated |

Each of these durations has a cleanup job in `jobs`, and relying on a manual run is forbidden.

---

## 7. Indexes and the hot queries

The indexes are not "all of them"; these are the indexes that solve queries that actually exist in
the requirements:

| Screen / query | The query | The index that serves it |
|----------------|-----------|--------------------------|
| Ticket list (default) | `where organization_id=? and status in (...) order by last_activity_at desc` | `(organization_id, status, last_activity_at desc)` |
| My tickets (agent) | `where organization_id=? and assigned_membership_id=? and status=?` | `(organization_id, assigned_membership_id, status)` |
| Late on SLA | `where organization_id=? and resolution_due_at < now()` | `(organization_id, resolution_due_at)` |
| Worker scan | `where organization_id=? and state=? and next_check_at<=now()` | `(organization_id, state, next_check_at)` |
| Ticket page | `where ticket_id=? order by created_at` | `(ticket_id, created_at)` |
| Customer search by name | `full_name ILIKE '%...%'` | GIN trigram on `full_name` |
| Ticket full-text search | `search_vector @@ query` | GIN on `tsvector` |
| A user's notifications | `where recipient_user_id=? order by created_at desc` | `(recipient_user_id, read_at, created_at desc)` |
| Entity audit | `where entity_type=? and entity_id=?` | `(entity_type, entity_id)` |
| Plan limits | `count(*) from tickets where organization_id=? and created_at >= ?` | `(organization_id, created_at)` |

**Rule:** every new query in any phase must pass `EXPLAIN ANALYZE` with realistic demo data (100,000
tickets) before it is accepted. An index that serves no query is removed.

---

## 8. Enforcing isolation inside the database (RLS)

```sql
-- an example on tickets; it repeats on the sensitive tables
ALTER TABLE tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE tickets FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON tickets
  USING (organization_id = current_setting('app.organization_id', true)::uuid)
  WITH CHECK (organization_id = current_setting('app.organization_id', true)::uuid);
```

**How it is used with Prisma:** every transaction opens with
`SET LOCAL app.organization_id = '<uuid>'` before any query. `SET LOCAL` rather than `SET` because
the value dies with the transaction, so no company stays "stuck" on a pooled connection.

**The account the application uses** is not the table owner and does not hold `BYPASSRLS`. Only the
migration account holds full privileges.

**When the policy is bypassed:** platform operations (Super Admin) and the jobs that walk every
company use a separate connection with a higher role that has specific, recorded privileges, rather
than disabling the policy on the shared connection.

**The cost:** every transaction pays one extra statement, and any query outside a transaction sees
zero rows. That is deliberate: it makes the mistake visible immediately.

The security detail and the tests are in `04-security.md`.

---

## 9. Migrations and demo data

| Item | Decision |
|------|----------|
| Migration tool | `prisma migrate` with SQL files reviewed by hand before applying |
| Migration order | a single chain (`migrate deploy`) — `db push` is forbidden outside a local environment |
| When they run | the `migrate` service once in Compose, and a CI step in production — never at the start of every replica (OPS-10) |
| A breaking migration | three steps: add the new column, backfill, remove the old one in a later migration |
| Demo data | `prisma/seed.ts` with `SEED_MODE=demo`, Arabic and English data, with no real person's data |
| Demo passwords | from an environment variable, and running the seed in production is forbidden (`NODE_ENV=production` refuses) |
| Rollback | a migration per change, with a written rollback plan when data moved |

---

## 10. Open points in the data design

| # | Point | Proposed decision | Needs approval? |
|---|-------|-------------------|-----------------|
| DBQ-01 | RLS on the sensitive tables, or application-level only? | apply RLS (decision D-03) | yes |
| DBQ-02 | UUIDv7 or a sequence with the UUID | UUIDv7, with a human number only for tickets | no |
| DBQ-03 | can a user hold more than one role in the same company? | one role per membership for now (as the requirements say), with multiplicity later through a `membership_roles` table | yes |
| DBQ-04 | money as `numeric` or as `bigint` in piastres | `numeric(12,2)` — clearer for accounting and reports | no |
| DBQ-05 | partition `audit_logs` by month | yes, if it passes five million rows | no |
| DBQ-06 | store article content as HTML or Markdown | HTML from a rich editor, sanitised on the backend | yes |
| DBQ-07 | archive conversations after two years | yes, archive rather than delete | no |

---

## Change log

| Date | Correction | Why |
|------|------------|-----|
| 11 December 2026 | the table count is 55, not 57 | the migrations build 55 base tables; a wrong count is the first thing a reader checks against the schema |
| 11 December 2026 | the member-to-department table is `membership_departments`, not `department_members` | the implemented name, and it carries the multiple-departments constraint |
| 11 December 2026 | the document was translated into English | the repository reads in English only; the product interface stays Arabic-first |
