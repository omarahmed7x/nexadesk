# 04 — Security and tenant data isolation

**Source:** PART 8 (multi-tenancy), PART 28 (security requirements), PART 23 (files), PART 19
(auditing).
**Related:** the implementation of the isolation layers is in `02-architecture.md` (section 7), the
tables are in `03-database.md`, permissions are in `05-permissions.md`.

---

## 1. The asset being protected

In a multi-tenant system the real asset is not "the site is up". The asset is **that one company
cannot see another company's data, and a user cannot do something they are not allowed to do**.
Everything else can be repaired; these two cannot: a leak does not come back, and trust is not built
twice.

| Asset | Why it matters | If it breaks |
|-------|----------------|--------------|
| Ticket and customer data | Commercial secrets and personal information | A leak, legal exposure, losing the customer |
| A user's identity and password | Full impersonation | Everything above, plus actions taken in their name |
| The audit log | Proof of who did what | Accountability is lost |
| Files | Contracts, invoices, images | Documents leak |
| Plan limits | The business model itself | Usage without payment |

---

## 2. Threat model

STRIDE methodology, and these threats are not generic theory: they are the threats that actually
happen in multi-tenant SaaS products of this shape.

| # | Threat | Category | Scenario | Control |
|---|--------|----------|----------|---------|
| T-01 | reading another company's data by id | Information disclosure | a user with a valid token changes `ticketId` in the path to another company's ticket | Prisma extension plus `organization_id` in every where plus RLS plus composite foreign keys |
| T-02 | modifying another company's data | Tampering | `PATCH /tickets/:id` on a ticket that is not theirs | same as T-01 plus an ownership check plus 404 rather than 403 (which would reveal existence) |
| T-03 | privilege escalation inside the company | Elevation of privilege | an agent tries to call `POST /roles` or edit their own permissions | permission guard plus the permission catalogue plus refusing edits to system roles |
| T-04 | impersonating a user over the socket | Spoofing | a client sends a different `senderId` on a message | identity comes from the token only, and the payload never names the sender |
| T-05 | leaking a socket room | Information disclosure | joining a `conv:...` room for a conversation you are not a member of | membership and company are checked on join, never the room name |
| T-06 | guessing a file link | Information disclosure | guessing a storage path | random names, short-lived signed URLs, an ownership check when the URL is issued |
| T-07 | leaking through the cache | Information disclosure | a cache key without `organizationId` | every key carries the company, plus a TTL, plus invalidation on write |
| T-08 | leaking through an export | Information disclosure | exporting a report with a filter that exceeds the user's scope | the export passes the same permission and scope layer, and the resulting file is confined to the company |
| T-09 | leaking through search | Information disclosure | a search result from another company | search is filtered by company and permission before ranking, not after |
| T-10 | session theft | Spoofing | XSS reads the token from storage | HttpOnly cookie plus CSP plus input sanitisation |
| T-11 | refresh token reuse | Spoofing | a stolen token is used after it was rotated | rotation plus reuse detection plus revoking the whole family |
| T-12 | password guessing | Spoofing | a dictionary attack on sign-in | rate limit plus progressive lockout plus Argon2id |
| T-13 | resetting a victim's password | Spoofing | abusing a reset link | a random hashed token, single use, short lifetime, and sessions revoked after the change |
| T-14 | a reused invitation | Elevation of privilege | opening an invitation link after it was accepted or cancelled | `token_hash` plus state plus expiry plus a company and email check |
| T-15 | SQL injection | Tampering | input in a filter or a search | parameterised Prisma plus `Prisma.sql` for raw queries plus no string concatenation |
| T-16 | stored XSS | Tampering | HTML in a ticket body or an article | HTML sanitised on the backend against an allow list plus CSP |
| T-17 | CSRF | Tampering | an external site sends a request with the user's account | SameSite=Lax plus a CSRF token on every mutating request plus an Origin check |
| T-18 | a forged payment webhook | Tampering | a fake "payment succeeded" request | signature verification plus amount and reference matching plus idempotency plus never trusting a frontend response |
| T-19 | exceeding plan limits | Elevation of privilege | creating more tickets than the limit | the limit is checked in the service inside the transaction, with a Redis counter for warnings only |
| T-20 | disabling auditing | Repudiation | an attempt to delete or edit a log row | UPDATE and DELETE forbidden on `audit_logs` to the application plus a separate read permission |
| T-21 | abusing Super Admin | Elevation of privilege | a platform account touching company data with no trace | a separate route, extra auditing on every operation, and no impersonation without a record |
| T-22 | uploading a malicious file | Tampering | an executable or a faked MIME type | MIME sniffed from the content plus an allow list plus a random name plus storage outside the public root plus a scan hook |
| T-23 | denial of service | Denial of service | many requests or heavy reports | rate limits plus a request size limit plus reports in a queue plus timeouts |
| T-24 | revealing that a company exists | Information disclosure | a different error message confirming an email or a company exists | uniform responses on registration and reset (the same answer every time) |
| T-25 | leaking into the log | Information disclosure | a token or a password in a log | automatic redaction of sensitive fields plus review of the log templates |

---

## 3. Tenant isolation — the full design

### 3.1 The six layers

| # | Layer | Where | What it enforces | If a user tries to bypass it |
|---|-------|-------|------------------|------------------------------|
| L1 | **Trusted claims** | `JwtAuthGuard` | `sub`, `org`, `role`, `ver` inside a signed token | a modified token means a failed signature means 401 |
| L2 | **Tenant context** | `TenantMiddleware` plus `AsyncLocalStorage` | the current company for every request | a request with no company on a company route is 400 |
| L3 | **Membership guard** | `TenantGuard` | active membership, matching role, company not suspended | 403, with no data in the response |
| L4 | **Query scoping** | `PrismaService` extension | injecting `organization_id` into every where/create/update/delete on every tenant table | a query with no company is an exception that stops the request |
| L5 | **Row-level security** | PostgreSQL | the table itself refuses another company's rows | zero rows, even if the query was written wrongly |
| L6 | **Isolation tests** | CI | 25 deliberate access attempts | the build fails |

### 3.2 How the Prisma extension works in practice

```ts
// design: apps/api/src/database/prisma-tenant.extension.ts
const TENANT_MODELS = new Set(['Ticket','TicketMessage','Customer','Conversation', ...]);

prisma.$extends({
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (!TENANT_MODELS.has(model)) return query(args);
        const orgId = tenantContext.get()?.organizationId;
        if (!orgId) throw new TenantContextMissingError(model, operation);

        args.where = { ...(args.where ?? {}), organizationId: orgId };
        if (operation === 'create')      args.data = { ...args.data, organizationId: orgId };
        if (operation === 'createMany')  args.data = args.data.map(d => ({ ...d, organizationId: orgId }));
        if (operation === 'upsert')      args.create = { ...args.create, organizationId: orgId };
        return query(args);
      },
    },
  },
});
```

**Related rules:**

- Every tenant table **must** be in `TENANT_MODELS`. A forgotten new table fails an automated test
  (which reads the table list from the schema and compares it with the set).
- Any raw query (`$queryRaw`) must run inside `withTenantTransaction`, which does
  `SET LOCAL app.organization_id`.
- Platform operations (Super Admin) go through a separate `PlatformPrismaService`, whose use is
  confined to the `platform-admin` module, and every call is written to the audit log.
- **No route without a permission (11 December 2026):** the guard refuses any protected route that
  does not declare its permission, but that only happens at request time. The test
  `test/route-permissions.e2e-spec.ts` reads the route metadata itself and fails if any route
  forgot `@RequirePermissions` or `@Public`, and it also prevents a writing route from being
  `@Public`.
- **Append-only is kept by a real guarantee (11 December 2026):** the database default privileges
  gave the application role `UPDATE` and `DELETE` on every new table, so `GRANT SELECT, INSERT`
  alone was not enough. Migration `20261211095000_append_only_grants` withdraws the extra rights
  from `audit_logs` and `platform_audit_logs`, and `DELETE` from `platform_settings`, and the test
  `test/append-only.e2e-spec.ts` proves it from the database side. Migration
  `20261211230000_append_only_trigger` adds a trigger that refuses UPDATE, DELETE and TRUNCATE for
  every caller, so the guarantee no longer depends on what the runtime role is called, and revokes
  the privileges from every non-owner role that holds them.
- Jobs open a context per company separately, and a job with no `organizationId` is refused before
  it runs.

### 3.3 Isolation test matrix

These are not recommendations; they are tests required in CI, and each must fail in the way written.

| # | Attempt | Expected | Test type |
|---|---------|----------|-----------|
| ISO-01 | `GET /tickets/:id` with a company B ticket using a company A token | 404 | integration |
| ISO-02 | `PATCH /tickets/:id` on a company B ticket | 404 and no change to the data | integration |
| ISO-03 | `POST /tickets/:id/replies` on a company B ticket | 404 | integration |
| ISO-04 | `GET /customers/:id` for a company B customer | 404 | integration |
| ISO-05 | `GET /conversations/:id/messages` for a company B conversation | 404 | integration |
| ISO-06 | downloading a file by a company B `fileId` | 404 | integration |
| ISO-07 | socket: joining a company B conversation room | refused and disconnected | e2e |
| ISO-08 | socket: sending a message to a conversation you are not a member of | joining another company's room is covered (`realtime.e2e-spec.ts`); **there is no direct test** for sending into a conversation you are not a member of | e2e |
| ISO-09 | searching for a word that exists in company B | zero results from B, and the same search inside B finds them (`iso-matrix.e2e-spec.ts`) | integration |
| ISO-10 | exporting a report with a `departmentId` from company B | **the item does not match the implementation**: report export (`/reports/tickets/export.csv`) takes no `departmentId` at all; it filters by period and requires `reports.export` | integration |
| ISO-11 | `GET /audit-logs` with a company B filter | 403/404 | integration |
| ISO-12 | changing `organizationId` in the body during creation | ignored, and the company from the token is used | integration |
| ISO-13 | a company A token with an `X-Organization-Id: B` header | 403 | integration |
| ISO-14 | a suspended member in the company using an old token | 401/403 | integration |
| ISO-15 | a user removed from the company using a valid token | 403 `MEMBERSHIP_REVOKED` (`iso-matrix.e2e-spec.ts`) | integration |
| ISO-16 | a Super Admin opening an ordinary company route | 403 (separate route) | integration |
| ISO-17 | an ordinary company user opening a platform route | 403 | integration |
| ISO-18 | a raw query with no company context | an exception plus a logged 500, zero rows | unit |
| ISO-19 | a new tenant table not registered in the extension | an automated test fails | unit |
| ISO-20 | a notification for a company B user from a company A event | refused | integration |
| ISO-21 | a queue job with no `organizationId` | refused before running (`mail.worker.spec.ts`: the job is dropped without sending and without touching the database) | unit |
| ISO-22 | a cache key with no company | **not implemented**: there is no cache layer with these keys in the current version; the item becomes live when the cache is built | unit |
| ISO-23 | a company B invitation accepted by an account that exists in company A | refused, or a membership created in B only | integration |
| ISO-24 | a portal customer opening another customer's ticket in the same company | 404 | e2e |
| ISO-25 | a ticket with a customer from another company (an attempt to link) | refused, and no ticket is created (`iso-matrix.e2e-spec.ts`) | integration |

---

## 4. Authentication and session security

| Item | Decision | Detail |
|------|----------|--------|
| Password storage | Argon2id | `memoryCost=19456 KiB`, `timeCost=2`, `parallelism=1` (values are tunable per server), and the hash is upgraded on sign-in when the settings changed |
| Access token | a short JWT | 15 minutes, carrying `sub`, `org`, `role` and `ver` (the permission version) |
| Refresh token | random, 256 bits | stored only as a hash, 7 days (30 with remember me) |
| Storage | HttpOnly, Secure, SameSite=Lax | LocalStorage is forbidden (AUTH-10) |
| Rotation | every refresh issues a new token and retires the old one | reusing a retired token revokes the whole family and records a security event |
| CSRF | double-submit token | a token in a non-HttpOnly cookie plus an `X-CSRF-Token` header, plus an `Origin` check |
| Lockout | progressive | 5 attempts means 15 minutes, 10 means an hour, 20 means a lock that needs the company owner |
| Revoking sessions | from the personal settings | revoking a session revokes the refresh family and adds the `jti` to a Redis blocklist until it expires |
| Changing the password | revokes every other session | except the current one |
| Email verification | required before full access | limited permissions before verification |
| Password reset | always the same response | never reveals whether the email exists (T-24) |
| Impersonation | forbidden in the first version | if added, it is recorded under both the actor and the impersonated user |

---

## 5. Input and output security

| Risk | Control |
|------|---------|
| invalid input | a Zod schema for every body, query and param, rejecting unknown fields (`strict`) |
| SQL injection | parameterised Prisma; raw queries only through `Prisma.sql`; no string built from input |
| stored XSS | HTML sanitised with an allow list (permitted elements and attributes are fixed) on the backend before storage |
| reflected XSS | automatic escaping in React, and `dangerouslySetInnerHTML` forbidden except for sanitised content |
| CSRF | SameSite cookie plus token plus an Origin check |
| SSRF | fetching user-supplied links on the server is forbidden (attachment links are stored as text only) |
| file upload | MIME sniffed from the bytes (`file-type`) rather than the extension, plus an allow list, plus a size limit, plus a random name |
| request size | 1 MB for JSON, 25 MB for uploads (adjustable per plan) |
| headers | Helmet: CSP, HSTS, X-Frame-Options=DENY, X-Content-Type-Options=nosniff, Referrer-Policy |
| CORS | an explicit origin list, `credentials: true`, `*` forbidden with credentials |
| rate limits | sign-in 10/minute/IP, reset 3/hour/email, ticket creation 30/hour/user, general 300/minute/IP, upload 20/hour/user |
| information disclosure in errors | the response carries `code` and `requestId` only; the detail is in the log, not the response |

---

## 6. File security

```mermaid
sequenceDiagram
    participant U as User
    participant A as API
    participant S as Storage
    U->>A: POST /files (multipart)
    A->>A: size check, MIME from the bytes, company, plan limits
    A->>S: store under a random name (org/yyyy/mm/uuid)
    A->>A: stored_files: status=pending, scan_status=pending
    A->>A: queue: files-scan
    A-->>U: 201 + fileId (not downloadable yet)
    A->>S: (when the scan passes) status=available
    U->>A: GET /files/:id/url
    A->>A: ownership check, company, permission on the entity
    A-->>U: signed URL (5 minutes)
```

**Rules:**
- A file is not downloadable before `status=available`.
- The original name is stored for display only and never enters the storage path.
- Files are not in the public web root; access is through signed links only.
- Deleting a file is a soft delete plus a job that removes the bytes after 30 days.
- Virus scanning is an integration point; when it is disabled, files stay `scan_status=skipped` and
  the interface shows that to the administrator.

---

## 7. Secrets and configuration

- Every secret comes from an environment variable, validated with Zod at boot (a missing variable
  means the application does not start).
- `.env` is in `.gitignore`, and `.env.example` carries empty keys with an explanation per variable.
- No secret in interface code (anything that reaches the browser is public).
- Secret rotation: changing `JWT_*_SECRET` supports several keys (current and previous) for a
  transition period.
- The repository is scanned before deployment with a secret scanner (gitleaks) in CI.
- Uploaded files in development are local and excluded from git.

---

## 8. Logging, auditing and personal data protection

| Item | Decision |
|------|----------|
| Fields redacted automatically in logs | `password`, `passwordHash`, `token`, `refreshToken`, `authorization`, `cookie`, `secret`, `apiKey`, `cardNumber` |
| Logging | structured JSON carrying `requestId`, `orgId`, `userId`, `route`, `status`, `durationMs` |
| Audit log | append-only, written inside the same transaction as the operation, and not editable by the application |
| What is never logged | passwords, tokens, file contents, card data |
| Company data export | for whoever holds `settings.manage`, a full export in a queue, recorded in the audit log |
| Data deletion request | a documented administrative path: export, then delete or anonymise, then record. No automatic deletion of accounting data |
| Breach notification | not specified in the requirements; it needs a decision (decision D-09) |

---

## 9. Security test plan

| Level | Tests |
|-------|-------|
| Unit | token signing and verification, lockout policy, hash validity, permission calculator, HTML sanitisation |
| Integration | the full ISO-01 to ISO-25 matrix, rate limits, CSRF, disallowed uploads, idempotency |
| E2E | the five negative scenarios from PART 30, plus language switching and mobile |
| Code review | every pull request that adds a data path must answer: where is the company? where is the permission? where is the audit entry? |
| Automated scanning | `gitleaks`, `npm audit`, dependency checks, ESLint with security rules |

**Before launch (Phase 8):** a written checklist executed item by item: every header, every rate
limit, every route without exception, every table registered in the extension, every cache key
carrying a company.

---

## 10. Explicit limits

- **No claim of a security or legal certification** (SEC-27). Any certificate (ISO/SOC/PCI) needs a
  specialist review and is not an output of this project.
- **Payment is a simulation**, so no card data is stored at all. Connecting a real gateway would
  need a new PCI design (never store a card, use hosted fields).
- **Virus scanning is an integration point**, not something actually tested without a service.
- **RLS is not a substitute for code review.** It is an extra defence layer, and its cost is that
  any query outside a transaction returns zero.
