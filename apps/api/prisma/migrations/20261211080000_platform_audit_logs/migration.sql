-- Platform audit log (docs/03-database.md, docs/04-security.md T-21).
--
-- The tenant trail (`audit_logs`) answers "who changed this organization's data". This table
-- answers the other question the security review asks: "what did platform administration do
-- across every organization" — including the changes that belong to no single tenant, such as
-- a plan's limits.
--
-- Append-only by grant: SELECT and INSERT only for the application role.
-- Row level security keeps the rows to a platform session: the policy only passes when the
-- transaction has set app.platform_admin = 'on', which only PlatformPrismaService does.
--
-- Additive only: nothing existing is altered or renamed.

CREATE TABLE "platform_audit_logs" (
    "id" UUID NOT NULL,
    "actor_user_id" UUID,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID,
    "before" JSONB,
    "after" JSONB,
    "ip" TEXT,
    "request_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "platform_audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "platform_audit_logs_created_at_idx" ON "platform_audit_logs"("created_at" DESC);
CREATE INDEX "platform_audit_logs_entity_type_entity_id_idx" ON "platform_audit_logs"("entity_type", "entity_id");
CREATE INDEX "platform_audit_logs_actor_user_id_created_at_idx" ON "platform_audit_logs"("actor_user_id", "created_at" DESC);

-- The entry survives the person who made it.
ALTER TABLE "platform_audit_logs" ADD CONSTRAINT "platform_audit_logs_actor_user_id_fkey"
  FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "platform_audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_audit_logs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "platform_audit_logs_platform_only" ON "platform_audit_logs"
  FOR ALL USING (nullif(current_setting('app.platform_admin', true), '') = 'on')
  WITH CHECK (nullif(current_setting('app.platform_admin', true), '') = 'on');

-- Append-only: no UPDATE, no DELETE for the application role.
GRANT SELECT, INSERT ON "platform_audit_logs" TO nexadesk_app;
