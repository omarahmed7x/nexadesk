-- Append-only must hold on any install, whatever the application role is called.
--
-- The earlier migration (20261211095000_append_only_grants) revoked UPDATE and DELETE from
-- `nexadesk_app` by name. That is only true when the runtime role has that exact name, and a
-- deployment that grants table privileges after `migrate deploy` (the documented non-Docker path
-- does) puts them back. A clean-room install with a differently named role showed the hole.
--
-- Two layers now, neither of which depends on a role name:
--   1. A trigger on the two audit trails refuses UPDATE, DELETE and TRUNCATE for every caller,
--      including a role that was granted those privileges after this migration ran.
--   2. Every non-owner role that currently holds those privileges on the audit tables has them
--      taken away, so the privilege list stays honest too.
--
-- Additive only: nothing is altered, renamed or dropped except privileges and triggers on the
-- three tables named here.

CREATE OR REPLACE FUNCTION audit_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'append-only table %: permission denied for %', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'Audit rows are never edited or deleted. Write a new entry instead.';
END $$;

DROP TRIGGER IF EXISTS audit_logs_append_only ON "audit_logs";
CREATE TRIGGER audit_logs_append_only
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();

DROP TRIGGER IF EXISTS audit_logs_no_truncate ON "audit_logs";
CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_append_only();

DROP TRIGGER IF EXISTS platform_audit_logs_append_only ON "platform_audit_logs";
CREATE TRIGGER platform_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON "platform_audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();

DROP TRIGGER IF EXISTS platform_audit_logs_no_truncate ON "platform_audit_logs";
CREATE TRIGGER platform_audit_logs_no_truncate
  BEFORE TRUNCATE ON "platform_audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_append_only();

-- Settings are meant to change; the single row must not disappear.
DROP TRIGGER IF EXISTS platform_settings_no_delete ON "platform_settings";
CREATE TRIGGER platform_settings_no_delete
  BEFORE DELETE ON "platform_settings"
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();

-- Take the rights away from every non-owner role that holds them, by discovery rather than by
-- name. Superusers bypass privileges anyway, so they are left out of the loop.
DO $$
DECLARE
  grantee_name text;
BEGIN
  FOR grantee_name IN
    SELECT DISTINCT g.grantee::text
    FROM information_schema.role_table_grants g
    WHERE g.table_schema = 'public'
      AND g.table_name IN ('audit_logs', 'platform_audit_logs', 'platform_settings')
      AND g.privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE')
      AND g.grantee <> current_user
      AND g.grantee NOT IN (SELECT rolname FROM pg_roles WHERE rolsuper)
  LOOP
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM %I', grantee_name);
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.platform_audit_logs FROM %I', grantee_name);
    EXECUTE format('REVOKE DELETE, TRUNCATE ON public.platform_settings FROM %I', grantee_name);
  END LOOP;
END $$;
