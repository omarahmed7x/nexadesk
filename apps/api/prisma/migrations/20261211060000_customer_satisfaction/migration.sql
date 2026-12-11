-- Customer satisfaction (docs/06-business-rules.md §6, docs/03-database.md).
--
-- One row per ticket, created when the ticket is resolved: it carries the hashed request token
-- and stays unrated until the customer answers, so the unique key on ticket_id is what enforces
-- "one rating per ticket" and also stops a second request being mailed when a ticket is resolved
-- again after a reopen.
--
-- Additive only: nothing existing is altered or renamed.

CREATE TABLE "customer_satisfaction" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "rating" SMALLINT,
    "comment" TEXT,
    "submitted_at" TIMESTAMPTZ(6),
    "request_token_hash" TEXT,
    "request_sent_at" TIMESTAMPTZ(6),
    "request_expires_at" TIMESTAMPTZ(6),
    "hidden_at" TIMESTAMPTZ(6),
    "hidden_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "customer_satisfaction_pkey" PRIMARY KEY ("id"),
    -- The row exists before the rating does, so the range check has to allow "not answered yet".
    CONSTRAINT "customer_satisfaction_rating_check" CHECK ("rating" IS NULL OR ("rating" BETWEEN 1 AND 5))
);

CREATE UNIQUE INDEX "customer_satisfaction_ticket_id_key" ON "customer_satisfaction"("ticket_id");
CREATE INDEX "customer_satisfaction_organization_id_submitted_at_idx" ON "customer_satisfaction"("organization_id", "submitted_at" DESC);
CREATE UNIQUE INDEX "customer_satisfaction_request_token_hash_key" ON "customer_satisfaction"("request_token_hash");

ALTER TABLE "customer_satisfaction" ADD CONSTRAINT "customer_satisfaction_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_satisfaction" ADD CONSTRAINT "customer_satisfaction_ticket_id_fkey"
  FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_satisfaction" ADD CONSTRAINT "customer_satisfaction_customer_id_fkey"
  FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "customer_satisfaction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customer_satisfaction" FORCE ROW LEVEL SECURITY;
CREATE POLICY "customer_satisfaction_tenant_isolation" ON "customer_satisfaction"
  FOR ALL USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON "customer_satisfaction" TO nexadesk_app;
