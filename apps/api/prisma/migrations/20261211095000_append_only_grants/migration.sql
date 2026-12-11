-- Make the append-only claim true (docs/04-security.md T-20, docs/12-rls-coverage.md).
--
-- The audit migrations wrote `GRANT SELECT, INSERT` and the docs said the application role
-- cannot edit or delete an entry. It could: this database carries default privileges that grant
-- the application role INSERT, SELECT, UPDATE and DELETE on every table the owner creates, so
-- the narrower grant was additive and the broader one stayed. A test that asks the database
-- (`test/append-only.e2e-spec.ts`) caught it; this migration takes the extra rights away.
--
-- Additive only: no table is altered or renamed, only the privileges on two audit tables and the
-- settings row are narrowed.

REVOKE UPDATE, DELETE ON "audit_logs" FROM nexadesk_app;
REVOKE UPDATE, DELETE ON "platform_audit_logs" FROM nexadesk_app;
-- Settings are meant to change, but the single row must not disappear.
REVOKE DELETE ON "platform_settings" FROM nexadesk_app;
