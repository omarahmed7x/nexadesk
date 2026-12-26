# Phase 8 — security review (static pass)

**Reviewed at:** commit b58be48, `apps/api/src`, `docker/nginx.conf`, `.gitignore`.
**Method:** reading the code and counting what it does. No penetration testing, no dependency audit
(no install is possible in the environment this was reviewed in), and no review of the JWT and
session cryptography beyond what is stated below. Those are still owed by this phase.

## Authorization coverage

A script counted every route handler in the API: **153 routes across 21 controllers**, and every one
of them carries one of `@RequirePermissions` / `@RequireAnyPermissions`, `@RequireAuth`, or
`@Public` — counting class-level decorators, so a controller marked once is not a hole. **Zero routes
are unmarked.** 122 of the 153 carry an explicit permission key; the remainder are the health probes,
the authentication entry points, a member's own session and notifications, and the customer portal,
each of which is either public by design or scoped to the caller.

Two guards are registered globally in `app.module.ts`, in this order: `JwtAuthGuard` then
`PermissionsGuard`, with `TenantContextInterceptor` after them. A route with no permission decorator
therefore still requires a session unless it says `@Public`, which is the direction that fails
closed.

## Brute force and abuse

- **Account lockout exists.** `auth.service.ts` locks an account for 15 minutes after 5 failed
  sign-ins (`MAX_FAILED_LOGINS = 5`, `LOCK_MINUTES = 15`) and clears the counter on success. This
  stops guessing one account's password.
- **Per-IP throttling does not exist outside the portal.** `RateLimitService` is a Redis-backed
  counter with separate buckets per address and per client address, and it is wired into the portal's
  password-reset endpoints only. `/auth/login`, `/auth/register`, `/auth/forgot-password` and
  `/auth/resend-verification` have no request-rate limit. Account lockout does not cover password
  spraying (one password, many accounts), registration flooding, or mail flooding through
  forgot-password.

  **This is the one finding of the review that I would call a defect rather than a gap:** the
  mechanism already exists, is tested, and is used one module over.

  **Fixed in this phase (5d524e3, unverified until CI runs).** All four endpoints now count, with two
  buckets on forgot-password. The limits are env-driven through `RATE_LIMIT_AUTH_*` with the defaults
  in `.env.example`; the e2e suite raises them for itself in `test/setup-env.ts`, because it registers
  hundreds of organizations from one address.

## Response headers

- The API runs `helmet` with `contentSecurityPolicy: false`, deliberately, because the API answers
  JSON and serves Swagger in development.
- `docker/nginx.conf` sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: strict-origin-when-cross-origin` and
  `Permissions-Policy: camera=(), microphone=(), geolocation=()` on the served web app.
- **No `Content-Security-Policy` is set anywhere.** For a React app that ships a bundle and calls one
  API origin, a policy is practical (default-src 'self', the API origin for connect-src, inline
  styles if the build needs them). Clickjacking is already covered by `X-Frame-Options: DENY`.

## Secrets

- `.gitignore` covers `.env` and `.env.local`; the only environment files in the repository are the
  two `.env.example` templates.
- A search of every tracked file for GitHub, Resend and webhook key shapes and for private-key
  blocks returns nothing. The CI workflow added in this phase repeats that check on every push, so it
  cannot regress silently.

## Isolation

Not re-derived here, because it is already proven by tests rather than by reading: row-level security
coverage is asserted against the database itself in `tenant-rls-coverage.e2e-spec.ts` and listed in
`docs/12-rls-coverage.md`; cross-tenant access is attacked in `iso-matrix.e2e-spec.ts`,
`tenant-tables.e2e-spec.ts`, `portal-isolation.e2e-spec.ts` and `route-permissions.e2e-spec.ts`;
department scope is attacked in `ticket-scope.e2e-spec.ts` and `reports-own-scope.e2e-spec.ts`.

## Owed by this phase

1. ~~Per-IP rate limiting on the four organization auth endpoints~~ (done above).
2. A Content-Security-Policy for the served web app.
3. A dependency audit (`pnpm audit` or Dependabot) — cannot run where this review was written.
4. A review of session and token handling: cookie flags per environment, refresh rotation, revocation.
5. File-upload handling: type sniffing, size limits, storage access control.
