-- Delivery state for outgoing mail (docs/13-email-delivery.md).
--
-- The table records what happened to each message: queued, sending, sent, failed or abandoned,
-- with the attempt count and the provider's message id. It deliberately has no body column:
-- every body carries a single-use link, and the body lives in the Redis queue until it is sent.
--
-- organization_id is nullable because a password reset can go to an account that belongs to no
-- organization (a portal customer). The policy below is strict equality, so such a row is only
-- reachable through the worker's unscoped connection and never through a tenant request.

CREATE TYPE "EmailDeliveryStatus" AS ENUM ('queued', 'sending', 'sent', 'failed', 'abandoned');

CREATE TABLE "email_deliveries" (
    "id" UUID NOT NULL,
    "organization_id" UUID,
    "to_email" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "status" "EmailDeliveryStatus" NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6),
    "provider" TEXT,
    "provider_message_id" TEXT,
    "last_error" TEXT,
    "sent_at" TIMESTAMPTZ(6),
    "failed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "email_deliveries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "email_deliveries_dedupe_key_key" ON "email_deliveries"("dedupe_key");
CREATE INDEX "email_deliveries_status_next_attempt_at_idx" ON "email_deliveries"("status", "next_attempt_at");
CREATE INDEX "email_deliveries_organization_id_created_at_idx" ON "email_deliveries"("organization_id", "created_at");

ALTER TABLE "email_deliveries" ADD CONSTRAINT "email_deliveries_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "email_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "email_deliveries" FORCE ROW LEVEL SECURITY;
CREATE POLICY "email_deliveries_tenant_isolation" ON "email_deliveries"
  FOR ALL USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON "email_deliveries" TO nexadesk_app;
