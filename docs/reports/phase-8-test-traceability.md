# Phase 8 — test traceability: TST and PERM

**Reviewed at:** commit 1cc272b. **Method:** reading `apps/api/test/`, the unit specs and the two
matrix tables (`docs/01-requirements.md` for TST, `docs/05-permissions.md` for PERM), then finding
the test that exercises each row. Where a row is covered by behaviour but the test does not cite the
identifier, it says so — a missing citation is not a missing test, and this document does not treat
it as one.

The ISO matrix is not repeated here: `docs/04-security.md` already carries ISO-01 to ISO-25 with an
implementation note per row, including the three gaps it names itself.

## TST — the testing requirements

| ID | Requirement | Evidence | Status |
|---|---|---|---|
| TST-01 | unit tests for the authentication services | no `*.spec.ts` in `modules/auth`; behaviour is covered by `email-verification.e2e-spec.ts`, `portal-session.e2e-spec.ts`, `security.e2e-spec.ts` | **integration only** |
| TST-02 | unit tests for permissions | no guard unit spec; `route-permissions.e2e-spec.ts` and `permission-catalogue.e2e-spec.ts` assert the metadata of every route instead | **integration only** |
| TST-03 | unit tests for the ticket logic | `modules/tickets/domain/ticket-state.machine.spec.ts` | covered |
| TST-04 | unit tests for the SLA calculator | `modules/sla/business-calendar.spec.ts`, `modules/sla/sla-state.spec.ts` | covered |
| TST-05 | unit tests for the subscription limits | `modules/billing/usage-state.spec.ts`, `plan-limits.e2e-spec.ts` | covered |
| TST-06 | unit tests for the notification rules | none found | **missing** |
| TST-07 | integration tests for the database | `tenant-tables.e2e-spec.ts`, `tenant-rls-coverage.e2e-spec.ts`, `append-only.e2e-spec.ts` | covered |
| TST-08 | integration tests for the REST APIs | 51 e2e suites | covered |
| TST-09 | integration tests for transactions | no suite is about transactions as such; `tickets.e2e-spec.ts` covers the number-counter transaction and the append-only suite covers the audit trigger | **partial** |
| TST-10 | integration tests for company isolation | `iso-matrix.e2e-spec.ts`, `tenant-tables.e2e-spec.ts` | covered |
| TST-11 | integration tests for file upload | `files.e2e-spec.ts` (including a refused type) | covered |
| TST-12 | integration tests for background jobs | `mail.worker.spec.ts`, `sla-scheduler.e2e-spec.ts`, `sweep-lock.e2e-spec.ts` | covered |
| TST-13 | E2E: registration through to a report | `onboarding.e2e-spec.ts` walks registration, verification, invitation, suspension and resend; it stops short of a report | **partial** |
| TST-14 | negative E2E: a customer reaching someone else's ticket | `portal-isolation.e2e-spec.ts` | covered |
| TST-15 | negative E2E: an employee reaching another company | `iso-matrix.e2e-spec.ts` | covered |
| TST-16 | negative E2E: a permission that was not granted | 18 suites assert 403; `reports-own-scope.e2e-spec.ts:127` is the clearest single case | covered |
| TST-17 | negative E2E: a disallowed upload | `files.e2e-spec.ts` | covered |
| TST-18 | negative E2E: resending a money request | `billing.e2e-spec.ts:126-132`, the same idempotency key twice | covered |
| TST-19 | E2E: changing language mid-work, RTL to LTR | no browser test exists; `i18n.test.ts` and `stores/ui.store.test.ts` assert keys and direction at the unit level | **missing** |
| TST-20 | E2E: every page on mobile | no browser test exists | **missing** |
| TST-21 | a test counts only when it was run and the result checked | process rule; see the caveat at the end | rule |

## PERM — the permission matrix

| ID | Case | Evidence | Status |
|---|---|---|---|
| PERM-01 | an Agent calls `POST /roles` | `security.e2e-spec.ts` | covered |
| PERM-02 | an Agent calls `GET /users` | `security.e2e-spec.ts` | covered |
| PERM-03 | a Manager edits company settings | `security.e2e-spec.ts` | covered |
| PERM-04 | an Admin deletes a ticket | `security.e2e-spec.ts` | covered |
| PERM-05 | an Admin edits a system role | `security.e2e-spec.ts` | covered |
| PERM-06 | an Owner deletes the last active Owner | `security.e2e-spec.ts` | covered |
| PERM-07 | an Agent views a ticket in another department | `ticket-scope.e2e-spec.ts` (behaviour, not cited) | covered |
| PERM-08 | an Agent views an unassigned ticket in their department | `ticket-scope.e2e-spec.ts` (behaviour, not cited) | covered |
| PERM-09 | a Customer calls a company route | `iso-matrix.e2e-spec.ts`, `portal-session.e2e-spec.ts` | covered |
| PERM-10 | a custom role missing a permission is refused | `security.e2e-spec.ts:74` creates custom roles; the refusal case is not cited | **partial** |
| PERM-11 | editing a role's permissions takes effect on the next request | none found | **missing** |
| PERM-12 | a Super Admin calls a company route | `iso-matrix.e2e-spec.ts` | covered |
| PERM-13 | a company user calls a platform route | `iso-matrix.e2e-spec.ts`, `platform-admin.e2e-spec.ts` | covered |
| PERM-14 | an Agent exports a report | `reports-own-scope.e2e-spec.ts:127` | covered |
| PERM-15 | a Manager sees only their own department in a report | `reports-own-scope.e2e-spec.ts` | covered |

## What this phase still owes

1. **A browser test layer.** TST-19 and TST-20 cannot be satisfied without one, and the specification
   asks for Playwright by name. Two suites would cover both: a language-and-direction walk and a
   mobile viewport walk over the main screens.
2. **Unit specs for auth, permissions and notifications** (TST-01, TST-02, TST-06). The e2e suites
   prove the behaviour end to end; what is missing is the fast, isolated level that catches a
   regression before the e2e run does.
3. **PERM-11**, which is the case that catches the most expensive class of bug: a permission edit
   that the server keeps honouring from a cache.
4. **TST-13 completed**: carry the onboarding path through to a report, so the eleven-step journey the
   specification describes is walked end to end.

## Caveat on this document

TST-21 is the rule that a test counts only when it was run. Nothing in this environment can run the
suite (no PostgreSQL server, no Redis, no working package install), so every status above is a
statement about what the code contains, not about a green run. The workflow added in this phase is
the harness that turns these into verified results, and until its first run is green this document
should be read as an inventory, not a certificate.
