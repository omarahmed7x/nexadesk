-- Row-level security for the tenant tables that exist today (Phase 2).
-- The seven product tables approved in D-03 get their policies in the same migration
-- that creates each of them (Phase 3/4); see docs/12-rls-coverage.md.
--
-- The application sets these inside a transaction, so they cannot leak through a
-- pooled connection:
--   SELECT set_config('app.organization_id', '<uuid>', true);
--   SELECT set_config('app.user_id', '<uuid>', true);

-- memberships: a row belongs to one organization, and a user may always read their own.
ALTER TABLE "memberships" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "memberships" FORCE ROW LEVEL SECURITY;
CREATE POLICY "memberships_tenant_isolation" ON "memberships"
  FOR ALL
  USING (
    "organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid
    OR "user_id" = nullif(current_setting('app.user_id', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid
  );

-- roles: organization roles are tenant data; system templates (organization_id IS NULL)
-- are readable by everyone and writable only outside a tenant context.
ALTER TABLE "roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "roles" FORCE ROW LEVEL SECURITY;
CREATE POLICY "roles_tenant_isolation" ON "roles"
  FOR ALL
  USING (
    "organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid
    OR "organization_id" IS NULL
  )
  WITH CHECK (
    "organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid
    OR "organization_id" IS NULL
  );

-- user_sessions: visible to the organization and to the user who owns the session.
ALTER TABLE "user_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "user_sessions_tenant_isolation" ON "user_sessions"
  FOR ALL
  USING (
    "organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid
    OR "user_id" = nullif(current_setting('app.user_id', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid
  );

-- invitations: strictly tenant data.
ALTER TABLE "invitations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invitations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "invitations_tenant_isolation" ON "invitations"
  FOR ALL
  USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);
