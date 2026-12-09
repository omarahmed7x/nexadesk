-- Two gaps that the first RLS pass exposed, both needed by the authentication flow:
--
-- 1. Signing in reads the role a user holds before an organization context exists.
--    The roles policy therefore also allows a row the current user's membership points at.
-- 2. Refreshing reads a session by the hash of the refresh token, which is the only
--    credential in hand. That lookup cannot know a tenant, so it goes through one
--    narrow SECURITY DEFINER function that returns at most the matching row.

DROP POLICY IF EXISTS "roles_tenant_isolation" ON "roles";
CREATE POLICY "roles_tenant_isolation" ON "roles"
  FOR ALL
  USING (
    "organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid
    OR "organization_id" IS NULL
    OR EXISTS (
      SELECT 1 FROM "memberships" m
      WHERE m."role_id" = "roles"."id"
        AND m."user_id" = nullif(current_setting('app.user_id', true), '')::uuid
    )
  )
  WITH CHECK (
    "organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid
    OR "organization_id" IS NULL
  );

CREATE OR REPLACE FUNCTION auth_session_by_hash(p_hash text)
RETURNS SETOF "user_sessions"
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT * FROM "user_sessions" WHERE "refresh_token_hash" = p_hash LIMIT 1;
$$;

REVOKE ALL ON FUNCTION auth_session_by_hash(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_session_by_hash(text) TO nexadesk_app;
