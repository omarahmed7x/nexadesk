# RLS coverage — the tables, their policies and their tests

**Purpose:** any table that holds company data must be protected at the database level, tied to a
policy and to a test. This document is the only reference: if a table is not listed here, its
protection is incomplete.

**Approved decision (D-03):** RLS on exactly seven tables: `tickets`, `ticket_messages`,
`customers`, `conversations`, `conversation_messages`, `stored_files`, `audit_logs`.

**Omar's decision (9 December 2026):** the mechanism is applied to the existing tables now, and each
of the seven tables gets its policy **in the same migration that creates it**, not in a later
ticket. This document proves both.

---

## 1. Core settings

| Item | Value | Why |
|------|-------|-----|
| Application role | `nexadesk_app` (LOGIN, not superuser, without `BYPASSRLS`) | The database owner bypasses RLS, so the application must connect as an ordinary role or every isolation test is a lie |
| Policy enforcement | `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` | `FORCE` stops even the owner from bypassing it |
| Tenant context | `set_config('app.organization_id', $1, true)` and `set_config('app.user_id', $1, true)` | The third argument `true` means `SET LOCAL`, that is inside the transaction only, so it cannot leak onto another pooled connection |
| Read shape | `nullif(current_setting('app.organization_id', true), '')::uuid` | With no context it returns `NULL`, and a comparison with `NULL` means zero rows |
| Pool access | every tenant query runs inside its own `$transaction` that carries the `set_config` | This is what prevents context bleed (ISO-24) |

---

## 2. Tables with RLS today (phases 2 and 3)

| Table | Policy | Rule | Tests that cover it |
|-------|--------|------|---------------------|
| `memberships` | `memberships_tenant_isolation` (ALL) | Read: rows of the current company, **or** the user's own rows (for the company switcher). Write: rows of the current company only | `security.e2e-spec.ts` → "a tenant table queried with no context returns no rows", "the same table returns rows inside a tenant transaction", "context does not bleed across pooled connections", "tampering with a membership id from another organization returns 404", "an organization cannot assign a role that belongs to another organization" |
| `roles` | `roles_tenant_isolation` (ALL) | Roles of the current company plus system templates (`organization_id IS NULL`) for reading only; writing templates is allowed with no company context (the seed) | "PERM-05: a system role template cannot be edited", "an organization cannot assign a role that belongs to another organization" |
| `user_sessions` | `user_sessions_tenant_isolation` (ALL) | Rows of the company, or the rows of the user who owns the session (rotation and revocation happen before any company context exists) | "PERM-06: the last owner cannot demote themselves" (relies on session revocation), "ISO-14: a suspended member loses access immediately", "refresh reuse revokes the family" (in the `auth` e2e) |
| `invitations` | `invitations_tenant_isolation` (ALL) | Company data explicitly: no exception for the user | "invites a new member and lets them accept", "ISO-23: an invitation to a second organization does not move an existing account" |
| `departments` | `departments_tenant_isolation` (ALL) | Rows of the current company only | `tenant-tables.e2e-spec.ts` |
| `customers` | `customers_tenant_isolation` (ALL) | Rows of the current company only | `tenant-tables.e2e-spec.ts` → "a customer written by one organization is invisible to the other" |
| `customer_notes` | `customer_notes_tenant_isolation` (ALL) | Rows of the current company only | `tenant-tables.e2e-spec.ts` → "a customer note cannot be read from another organization" |
| `stored_files` | `stored_files_tenant_isolation` (ALL) | Rows of the current company only | `tenant-tables.e2e-spec.ts` → "a stored file row is tenant isolated too" |
| `tickets` | `tickets_tenant_isolation` (ALL) | Rows of the current company only | `tenant-tables.e2e-spec.ts`, and `tickets.e2e-spec.ts` → "never shows another organization's ticket" |
| `ticket_messages` | `ticket_messages_tenant_isolation` (ALL) | Rows of the current company only | `tickets.e2e-spec.ts` → "keeps an internal note out of a list that asks for public messages only" plus the isolation test |
| `ticket_activities` | `ticket_activities_tenant_isolation` (ALL) | Rows of the current company only | `tickets.e2e-spec.ts` → "stores an attachment, returns the same bytes, and keeps the activity trail" |
| `ticket_categories` | `ticket_categories_tenant_isolation` (ALL) | Rows of the current company only | `tenant-tables.e2e-spec.ts` |
| `ticket_counters` | `ticket_counters_tenant_isolation` (ALL) | Rows of the current company only | `tickets.e2e-spec.ts` → "gives two tickets opened one after the other consecutive numbers" |
| `ticket_attachments` | `ticket_attachments_tenant_isolation` (ALL) | Rows of the current company only | `tickets.e2e-spec.ts` → downloading an attachment from another organization returns 404 |
| `ticket_tags` | `ticket_tags_tenant_isolation` (ALL) | Rows of the current company only | `tickets.e2e-spec.ts` → "creates a tag once…", and "never lets one organization tag a ticket with another organization's tag" |
| `ticket_tag_links` | `ticket_tag_links_tenant_isolation` (ALL) | Rows of the current company only | `tickets.e2e-spec.ts` → "assigns tags to a ticket, records the change, and filters the list by tag" plus the other-organization tag test (404 `TAG_NOT_FOUND`) |
| `conversations` | `conversations_tenant_isolation` (ALL) | Rows of the current company only | `conversations.e2e-spec.ts` → "never shows another organization's conversation or lets it be written to" |
| `conversation_participants` | `conversation_participants_tenant_isolation` (ALL) | Rows of the current company only | Same test: a conversation created with participants in company A cannot be read from company B |
| `conversation_messages` | `conversation_messages_tenant_isolation` (ALL) | Rows of the current company only | Same test: writing a message into company A's conversation from company B returns 404 |
| `conversation_read_states` | `conversation_read_states_tenant_isolation` (ALL) | Rows of the current company only | Same test: marking company A's conversation as read from company B returns 404 |
| `message_attachments` | `message_attachments_tenant_isolation` (ALL) | Rows of the current company only | Same conversations test: a file from another conversation is refused with 404 when linked to a message |
| `customer_satisfaction` | `customer_satisfaction_tenant_isolation` (ALL) | Rows of the current company only, and the portal also filters on the customer | `csat.e2e-spec.ts` → "never lets a customer rate a ticket that is not theirs": another customer in the same company gets 404 on the rating |
| `audit_logs` | `audit_logs_tenant_isolation` (ALL) | Rows of the current company only, and the table privilege is `SELECT, INSERT` only (append-only) | `audit-log.e2e-spec.ts` → "never shows one organization the other organization trail" |
| `usage_notices` | `usage_notices_tenant_isolation` (ALL) | Rows of the current company only, and the sweep enters each company's context separately | `usage-notices.e2e-spec.ts` → "keeps one organization's notices away from another": one company's notices do not appear in another company's bell, and reading outside a company context returns zero |
| `notifications` | `notifications_tenant_isolation` (ALL) | Rows of the current company only, and the service also filters on the recipient | `conversations.e2e-spec.ts` → "tells the other members about a new message, and lets them clear it": another organization trying to read or clear someone else's notification gets 404 |

### `SECURITY DEFINER` functions (two narrow doors, each with a written reason)

| Function | What it reads | Why it must bypass RLS | Test |
|----------|---------------|------------------------|------|
| `auth_session_by_hash(text)` | one session row by the refresh token hash | Refresh happens with the token alone, before any company or user context exists | "refresh rotates the token pair", "reuse of a rotated refresh token revokes the family" |
| `auth_invitation_by_hash(text)` | one invitation row by the token hash | Accepting an invitation happens before any account or session exists | "invites a new member and lets them accept", "ISO-23" |

Both are `REVOKE ALL ... FROM PUBLIC` with `GRANT EXECUTE` to `nexadesk_app` only, and both return at
most one row.

---

## 3. The seven approved tables (D-03) — each with its policy in the same migration

| Table | Phase | The migration that creates it and its policy | Planned read policy | Test required before the phase closes |
|-------|-------|----------------------------------------------|---------------------|--------------------------------------|
| `customers` | Phase 3 — done in `20261209150000_support_foundation` | Same migration that creates the customers table | Rows of the current company only; soft-deleted rows never appear | Company A's customer does not appear in company B's list, and `GET /customers/:id` with an id from company B returns 404 |
| `tickets` | Phase 3 | Same migration that creates the tickets table | Rows of the current company only | Company B's ticket cannot be read or changed from a company A session, even after changing the id in the request |
| `ticket_messages` | Phase 3 | Same migration that creates the ticket messages table | Rows of the company plus a second policy preventing the customer from reading `is_internal` | An internal note can never appear in any response to the customer (Phase 3 exit criterion) |
| `conversations` | Phase 4 | Same migration that creates the conversations table | Rows of the current company only | Company B's conversation cannot be read from company A |
| `conversation_messages` | Phase 4 | Same migration that creates the conversation messages table | Rows of the current company only | A message from company B's conversation does not appear, and resending with the same `client_message_id` does not duplicate |
| `stored_files` | Phase 3 — done in `20261209150000_support_foundation` | Same migration that creates the files table | Rows of the company plus `visibility`, which blocks public access | Downloading a file with an id from company B returns 404, and a soft-deleted file does not come back |
| `audit_logs` | Phase 7 | Same migration that creates the audit log table | Read behind a separate permission, and `UPDATE`/`DELETE` forbidden to the application (append-only policy) | ISO-11: `GET /audit-logs` with a company B filter returns 403/404, and an attempt to edit a row is refused at the database level |
| `platform_audit_logs` | Phase 7 | migration `20261211080000_platform_audit_logs` | Policy `app.platform_admin = 'on'` only, with the GUC set inside `PlatformPrismaService` alone; `SELECT, INSERT` only | T-21: `GET /platform/audit-logs` with a company token returns 403 (`platform-admin.e2e-spec.ts`) |

> Note: `departments`, `categories`, `sla_policies`, `knowledge_articles`, `notifications` and
> other company tables are not among the seven approved ones, but they get the same treatment when
> they are created. The seven are the agreed minimum, not the maximum.

---

## 4. How to check it yourself

```bash
# 1) the actual policies on the database
psql "$DATABASE_URL" -c "SELECT tablename, policyname, cmd FROM pg_policies WHERE schemaname='public' ORDER BY tablename"

# 2) a read with no company context (should be zero rows)
psql "$APP_DATABASE_URL" -c "SELECT count(*) FROM memberships"

# 3) a read inside a transaction with a company context
psql "$APP_DATABASE_URL" -c "BEGIN; SELECT set_config('app.organization_id','<uuid>',true); SELECT count(*) FROM memberships; COMMIT;"

# 4) the tests
pnpm --filter @nexadesk/api test        # unit
pnpm --filter @nexadesk/api test:e2e    # isolation, permissions and RLS
```

## 5. Change log

| Date | Change | Reason |
|------|--------|--------|
| 9 December 2026 | `20261209131000_row_level_security` | First application: four existing tables |
| 9 December 2026 | `20261209132000_rls_auth_paths` | Sign-in reads the role before any company context exists, and refresh reads the session by token |
| 9 December 2026 | `20261209132500_rls_session_own_rows` | Session rotation and revocation happen before any company context exists |
| 9 December 2026 | `20261209133000_rls_invitation_lookup` | Accepting an invitation happens before any account or session exists |
| 9 December 2026 | `20261209142000_require_email_verification` | Email confirmation is required before sign-in, and older accounts were backfilled as confirmed |
| 9 December 2026 | `20261209150000_support_foundation` | `departments`, `customers`, `customer_notes`, `stored_files` created with their policies in the same migration |
| 9 December 2026 | `20261209172030_tickets_support` | `tickets`, `ticket_messages`, `ticket_activities`, `ticket_categories`, `ticket_counters` under the same rule |
| 9 December 2026 | `20261209193656_ticket_attachments` | `ticket_attachments` under the same rule |
| 9 December 2026 | `20261209195230_ticket_tags` | `ticket_tags` and `ticket_tag_links` under the same rule: a tag is shared inside the organization, and a tag link is read and written only inside its company |
| 9 December 2026 | `20261209200050_conversations` | `conversations`, `conversation_participants`, `conversation_messages`, `conversation_read_states` under the same rule, with two partial unique indexes on participants (one member per conversation, one customer) |
| 10 December 2026 | `20261210071518_notifications` | `notifications` under the same rule, with a 90-day retention in the `expires_at` column |
| 10 December 2026 | `20261210094500_message_attachments` | `message_attachments` (conversation message attachments) under the same conversations policy, with a unique index on (message, file) |
| 11 December 2026 | `20261211060000_customer_satisfaction` | `customer_satisfaction` under the same rule, with a unique key on `ticket_id` that enforces "one rating per ticket" and blocks a second request after reopening |
| 11 December 2026 | `20261211070000_audit_logs` | `audit_logs` with its policy, and a `SELECT, INSERT` grant only, so the log cannot be edited or deleted by the application |
| 11 December 2026 | `20261211080000_platform_audit_logs` | `platform_audit_logs` with its `app.platform_admin` policy, and a `SELECT, INSERT` grant only |
| 11 December 2026 | `20261211101000_no_hard_delete` | `DELETE` withdrawn on `organizations`, `users` and `tickets` from the application role: the "no hard delete from the application" rule in docs/03 is now kept by the grant. The new test `test/tenant-rls-coverage.e2e-spec.ts` asks the database that every table with an `organization_id` has RLS enabled and forced and at least one policy |
| 11 December 2026 | `20261211095000_append_only_grants` | **Hole fixed**: the database default privileges gave `nexadesk_app` every right (`INSERT, SELECT, UPDATE, DELETE`) on every new table, so the `GRANT SELECT, INSERT` in the audit migration took nothing away — the log was **editable and deletable** by the application despite the documentation saying otherwise. This migration withdraws `UPDATE, DELETE` on `audit_logs` and `platform_audit_logs`, and `DELETE` on `platform_settings`. The test `test/append-only.e2e-spec.ts` asks the database itself as the application role and prevents the hole from returning |
| 11 December 2026 | `20261211230000_append_only_trigger` | **The rule no longer depends on a role name**: a trigger refuses UPDATE, DELETE and TRUNCATE on both audit trails (and DELETE on the platform settings row) for every caller, including a role that was granted those privileges after the migration ran, and the migration revokes them from every non-owner role that holds them, discovered from the catalog. Proven on a clean install with a role named `support_runtime` holding all privileges: insert succeeds, update, delete and truncate are refused |
| 11 December 2026 | `20261211050000_usage_notices` | `usage_notices` under the same rule, with the company policy in the same migration. The table is additive: no existing table changed, and the notices themselves live in the existing `notifications` |
| 11 December 2026 | document corrected | the knowledge base table is `knowledge_articles` (this document said `knowledge_base_articles`), and the member-to-department table is `membership_departments`; both names now match the schema |
| 11 December 2026 | `20261211030000_billing` | `subscriptions`, `subscription_events`, `invoices`, `invoice_line_items`, `payment_transactions` under the same rule. `subscription_plans` and `plan_features` are platform tables (no `organization_id`) so they carry no RLS, and the application role holds `SELECT` on them only |
