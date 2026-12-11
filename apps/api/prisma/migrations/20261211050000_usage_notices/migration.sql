-- Plan usage notices (docs/06-business-rules.md §3.2, docs/12-rls-coverage.md).
--
-- `notifications` already stores what a member is shown, and it is not touched here. This table
-- is the flag beside it: one row per limit, per level, per billing period, which is what stops a
-- sweep that runs every minute from writing the same 80% warning on every pass. The row also
-- keeps what the mail driver said, because delivery is recorded and not guaranteed on this
-- deployment (no verified sending domain yet, docs/13-email-delivery.md).
--
-- Additive only: nothing existing is altered or renamed.

CREATE TABLE "usage_notices" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "limit_kind" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "period_start" TIMESTAMPTZ(6) NOT NULL,
    "used" INTEGER NOT NULL,
    "limit" INTEGER NOT NULL,
    "percent" INTEGER NOT NULL,
    "notified_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "email_sent_at" TIMESTAMPTZ(6),
    "email_error" TEXT,
    CONSTRAINT "usage_notices_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "usage_notices_organization_id_limit_kind_level_period_start_key"
  ON "usage_notices"("organization_id", "limit_kind", "level", "period_start");
CREATE INDEX "usage_notices_organization_id_notified_at_idx" ON "usage_notices"("organization_id", "notified_at");

ALTER TABLE "usage_notices" ADD CONSTRAINT "usage_notices_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "usage_notices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "usage_notices" FORCE ROW LEVEL SECURITY;
CREATE POLICY "usage_notices_tenant_isolation" ON "usage_notices"
  FOR ALL USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON "usage_notices" TO nexadesk_app;
