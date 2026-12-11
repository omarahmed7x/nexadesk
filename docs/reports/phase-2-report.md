# Phase 2 report: identity and multi-tenancy

**Repository:** https://github.com/omarahmed7x/nexadesk — private at the time of this report (it is public now), branch `main`, last commit `186f571`.
**Date:** 9 December 2026.

---

## 1. Overview

Phase 2 is identity and isolation: who the user is, what they are allowed to do, and how one organization
never sees another's data even if someone tampers with the API or with identifiers. The work is all on the
server and in the database, and the frontend only shows the state, it is not what protects.

**What was verified:** all seven requirements you asked for were built and run. Sign-in and sign-out with
token rotation and session revocation, password reset, member invitations, roles and permissions enforced
on every API route (with deny by default), isolation at the backend and database level with RLS, and
security and integration tests proving both. The real numbers are in section 4.

**What was not verified:** `docker compose up` has still not been run, because the environment I work in
has no Docker daemon. All the components (PostgreSQL, Redis, the API and the frontend) were started
directly and worked, but the first Compose run on your machine is the final proof. And email still runs on
the `log` driver (writing the message to the log) until phase 5, meaning invitation and password reset
links do not actually arrive by email right now.

---

## 2. The functionality that was built

### 2.1 Sign-in, sign-out and token rotation

- `POST /auth/login` returns a short-lived access token in an `httpOnly` cookie, and a refresh token in a
  second `httpOnly` cookie. The browser cannot read them, so the frontend relies on the cookies and keeps
  no token in storage.
- `POST /auth/refresh` rotates the refresh token: every use revokes the old token and issues a new one. If
  the same token is used again (theft or replay), the server revokes **the whole session family**
  immediately. A test proves it.
- `POST /auth/logout` closes the current session and clears the cookies. `GET /auth/sessions` lists the
  user's active sessions, and `DELETE /auth/sessions/:id` revokes one session.
- The account locks temporarily after five wrong sign-in attempts, with one unified error message
  (`INVALID_CREDENTIALS`) so we do not leak whether an email is registered.

### 2.2 Password reset and invitations

- `POST /auth/forgot-password` always returns the same response, whether the email exists or not. The
  token is stored as a hash only, is valid for an hour, and is consumed once.
- `POST /auth/reset-password` changes the password **and closes every session of the user**.
- `POST /invitations` (with the `users.invite` permission) invites an email with a single role, the
  invitation is valid for 7 days, and `DELETE /invitations/:id` revokes it.
- `POST /invitations/accept` is public (no sign-in) and adds **a membership in the organization that
  invited only**. If the account already exists in another organization, its old membership is not
  touched (ISO-23 is covered by a test).

### 2.3 Roles and permissions

- 66 permissions in one catalogue, and 4 system templates: `owner` (66), `admin` (64), `manager` (44),
  `agent` (25).
- **Every new organization copies the four templates at registration**, and the first member takes
  `owner`. (This was missing and I found it while taking the screenshots: the organization was created
  with one role only, so there was no role to invite anyone with. Fixed and re-tested.)
- `PermissionsGuard` refuses any route that does not declare its permissions. So if someone forgets
  `@RequirePermissions` on a new route, the route closes rather than opens.
- Custom roles: create, edit and delete with the `roles.*` permissions, and the system templates are not
  editable.
- A last guard: an owner cannot change their own role or deactivate themselves, and the organization
  cannot be left without an owner (PERM-06).

---

## 3. Isolation and RLS

### 3.1 The mechanism

- Every query on a company table goes through an extended Prisma client that adds the organization
  condition from the request context, and refuses to run without a context at all.
- The context is set in the database with `set_config('app.organization_id', $1, true)` inside a
  transaction, and the third parameter `true` means `SET LOCAL`, so the setting dies with the end of the
  transaction and cannot leak onto another connection in the pool.
- The application connects as the `nexadesk_app` role (not a superuser, and without `BYPASSRLS`). The
  database owner bypasses RLS, so if the application connected as it, every isolation test would be a lie.
- The four tables that have `ENABLE` and `FORCE ROW LEVEL SECURITY`: `memberships`, `roles`,
  `user_sessions`, `invitations`.
- Only two narrow doors bypass RLS, both `SECURITY DEFINER`, both returning one row at most, and both
  granted to `nexadesk_app` only: `auth_session_by_hash` (refreshing a token before a context exists) and
  `auth_invitation_by_hash` (accepting an invitation before an account exists).

### 3.2 The seven approved tables (D-03)

| Table | The phase that creates it |
|-------|---------------------------|
| `customers` | phase 3 |
| `tickets` | phase 3 |
| `ticket_messages` | phase 3 |
| `stored_files` | phase 3 |
| `conversations` | phase 4 |
| `conversation_messages` | phase 4 |
| `audit_logs` | phase 7 |

Each one takes its policy **in the same migration that creates it**, not a later ticket, and each has a
planned read policy and a required test before its phase closes. The full detail is in
`docs/12-rls-coverage.md`, which also documents every current table, its policy and the tests covering it.

### 3.3 Your six conditions

| Condition | Result |
|-----------|--------|
| 1. the mechanism on the existing tables with real isolation tests | done: 4 tables, tests in section 4 |
| 2. each of the seven tables takes its policy in the same migration that creates it | done: written and documented by phase, and the machinery is ready |
| 3. documentation tying each table to its policies and tests | done: `docs/12-rls-coverage.md` |
| 4. access across organizations blocked while identifiers are tampered with | done: ISO-12/13/14/23 plus a test with a membership id from another organization |
| 5. `SET LOCAL` correct inside transactions with no leak across the pool | done: a test with 24 concurrent requests across two organizations |
| 6. the migrations in order on a completely new database | done: 6 migrations on a new database, and the whole test suite passed on it |

---

## 4. The tests and the actual results

```
API unit:  3 suites, 8 tests   -> 8 passed
API e2e:   2 suites, 21 tests  -> 21 passed
Web unit:  3 suites, 9 tests   -> 9 passed
Typecheck (api + web): clean.  Web production build: succeeded.
```

The security and integration tests by name (`apps/api/test/security.e2e-spec.ts`):

| Test | What it proves |
|------|----------------|
| PERM-01 / 02 / 03 | `agent` can create neither a role nor see the user list nor the role list (a 403 from the server) |
| PERM-05 | a system template cannot be edited |
| PERM-06 | the last owner cannot demote themselves |
| PERM: custom role | the owner really creates a custom role |
| another organization's role | cannot be assigned to anyone in another organization |
| ISO-12 | an `organizationId` in the body is ignored in favour of the token |
| ISO-13 | one organization's token cannot be pointed at another organization through a header |
| ISO-14 | a suspended member loses access immediately |
| ISO-23 | an invitation to another organization does not move an existing account |
| an id from another organization | `PATCH` on another organization's membership returns 404 |
| without a context | the table returns zero rows |
| inside a transaction | it returns the right organization's rows |
| the protected client | refuses to run without a context |
| pool leakage | 24 concurrent contexts across two organizations, each confirming the ordinary read, the read under RLS alone, and that the connection kept no setting after the transaction |

---

## 5. A new database from zero

I created a completely new database and applied the migrations in order: six migrations, all successful,
four policy groups present, the application role's grants confirmed, and the full e2e suite (21 tests)
passed against that new database.

Along the way I found a real problem: the migrations alone do not produce a working database. Registration
returned 500 on the new database because the permission catalogue and the role templates come from the
seed, and `docker-compose` did not run it. Fixed: the `migrate` service now runs `migrate deploy` followed
by the seed, the `postgres` service now loads `docker/postgres/init` (the script was written but not
wired, meaning the application role would never have been created in Compose at all), and the API now
connects as `nexadesk_app` rather than as the superuser.

---

## 6. The screens

These screens run on the real API, not on fakes: sign-in, forgot password, reset password, accepting an
invitation, users (invite, change role, deactivate, cancel an invitation), roles and permissions (the real
catalogue and creating a role), and active sessions with revocation.

The attached images (15, all from the running application):

1. `01-login-ar-light` — sign-in, Arabic light
2. `02-login-ar-dark` — Arabic dark
3. `03-login-en-light` — English light
4. `04-login-en-dark` — English dark
5. `05-login-ar-mobile` — mobile
6. `06-forgot-ar-light` — forgot password
7. `07-dashboard-ar-light` — the dashboard after signing in
8. `08-users-ar-light` — users (one real member plus the invitation form with the four roles)
9. `09-users-en-dark` — the same screen, English dark
10. `10-roles-ar-light` — roles with their real permissions (66/64/44/25)
11. `11-roles-en-light` — English light
12. `12-sessions-ar-light` — active sessions (a Chrome session and a curl session from the registration test)
13. `13-sessions-en-dark` — English dark
14. `14-users-ar-mobile` — mobile
15. `15-roles-en-mobile-dark` — mobile dark

An honesty note: the users screen holds one real member (you), because there is no other real user in the
database, and I did not add fake members just to make the picture look full.

---

## 7. The repository

- https://github.com/omarahmed7x/nexadesk — private at the time of this report.
- The new commits in this phase are split logically: `ed9d6c7` the organization context, the isolation
  extension and the schema, `c7b7936` authentication, sessions and the guards, `ca8e2e6` roles,
  invitations and user sessions with the RLS policies and the tests, `e14d1bc` wiring Compose to the
  application role, the seed and the coverage documentation, `7d5e9bf` the frontend screens, `186f571`
  copying the role templates with every organization.

---

## 8. What was deliberately not done, and known issues

1. **`docker compose up` was not run** — there is no Docker daemon in my environment. The path was fixed
   logically (the application role, the seed, the network) but the actual run has to happen on your side.
2. **Email is not sent** — `MAIL_DRIVER=log` writes the message to the log. Invitation and password reset
   links exist in the log only. The real wiring (SMTP/Mailpit) is phase 5.
3. **Email verification (`verify-email`) exists in the API** but has no screen, and sign-in is not blocked
   before verification — that is a product decision needing your view: do we block sign-in before
   verification or not?
4. **There is no register-a-new-organization screen** in the frontend. The endpoint works and is used in
   the tests, but the screen itself was not built because it is not one of this phase's requirements.
5. **There is no sign-out-of-all-devices in the frontend** — the API allows revoking session by session,
   and the password reset closes all of them.
6. **Sessions do not show a readable device type** — they show the raw user-agent as it is.
7. **A local development account** named `omar@nexadesk.dev` on the `nexadesk` organization exists in my
   local database only (its password is `NexaDesk-Dev-2026`). It is not set in any other environment, and
   it is better to change it from the password reset screen if you want to try it yourself.
8. **RLS on 4 tables only for now** — that is not a shortfall, it is the decision you chose (choice 1):
   each of the remaining seven takes its policy in the same migration that creates it.

---

## 9. What comes next

The next phase (phase 3) is core support: customers, departments, tickets in full (list, create, detail,
messages, internal notes, attachments, activity). At that point `customers`, `tickets`, `ticket_messages`
and `stored_files` are created with their RLS policies in the same migrations, with their own isolation
tests.

**I will not start phase 3 before you review this report.** I am waiting for: your review of the phase,
your decision on item 3 (blocking sign-in before email verification or not), and any note on the screens.
