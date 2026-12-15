-- The organization's own session idle timeout (settings.security).
--
-- Nullable on purpose: no value means the session lives until its refresh token expires, which is
-- the behaviour every existing organization keeps after this migration. The column lives on the
-- organization row the tenant policies already protect, so no new policy is needed.

ALTER TABLE "organizations" ADD COLUMN "session_idle_minutes" INTEGER;
