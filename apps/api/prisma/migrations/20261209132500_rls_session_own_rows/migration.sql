-- A session row belongs to the organization and to the user. Rotation and revocation
-- happen before any organization context exists (the refresh token is the credential),
-- so the write policy must also accept the row's own user, exactly like the read policy.
DROP POLICY IF EXISTS "user_sessions_tenant_isolation" ON "user_sessions";
CREATE POLICY "user_sessions_tenant_isolation" ON "user_sessions"
  FOR ALL
  USING (
    "organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid
    OR "user_id" = nullif(current_setting('app.user_id', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid
    OR "user_id" = nullif(current_setting('app.user_id', true), '')::uuid
  );
