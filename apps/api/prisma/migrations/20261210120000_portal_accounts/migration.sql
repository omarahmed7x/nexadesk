-- Portal accounts (D-10): a real customer account linked to customers.user_id.
-- One new table for the invite / password-reset token, plus a RESTRICTIVE row-level policy that
-- keeps a customer session inside its own rows even if application code forgets a filter.

CREATE TYPE "CustomerAccountTokenPurpose" AS ENUM ('invite', 'password_reset');

CREATE TABLE "customer_account_tokens" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "purpose" "CustomerAccountTokenPurpose" NOT NULL DEFAULT 'invite',
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_account_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "customer_account_tokens_token_hash_key" ON "customer_account_tokens"("token_hash");
CREATE INDEX "customer_account_tokens_customer_id_purpose_idx" ON "customer_account_tokens"("customer_id", "purpose");
CREATE INDEX "customer_account_tokens_organization_id_expires_at_idx" ON "customer_account_tokens"("organization_id", "expires_at");

ALTER TABLE "customer_account_tokens" ADD CONSTRAINT "customer_account_tokens_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_account_tokens" ADD CONSTRAINT "customer_account_tokens_customer_id_fkey"
  FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_account_tokens" ADD CONSTRAINT "customer_account_tokens_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "customer_account_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customer_account_tokens" FORCE ROW LEVEL SECURITY;
CREATE POLICY "customer_account_tokens_tenant_isolation" ON "customer_account_tokens"
  FOR ALL USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON "customer_account_tokens" TO nexadesk_app;

-- Portal isolation layer two: when a request is a customer session, app.customer_id is set and
-- every one of these tables may only show that customer's rows. Team requests never set the
-- variable, so their behaviour does not change.
CREATE POLICY "tickets_portal_customer_scope" ON "tickets" AS RESTRICTIVE FOR ALL
  USING (
    nullif(current_setting('app.customer_id', true), '') IS NULL
    OR "customer_id" = nullif(current_setting('app.customer_id', true), '')::uuid
  )
  WITH CHECK (
    nullif(current_setting('app.customer_id', true), '') IS NULL
    OR "customer_id" = nullif(current_setting('app.customer_id', true), '')::uuid
  );

CREATE POLICY "customers_portal_customer_scope" ON "customers" AS RESTRICTIVE FOR ALL
  USING (
    nullif(current_setting('app.customer_id', true), '') IS NULL
    OR "id" = nullif(current_setting('app.customer_id', true), '')::uuid
  )
  WITH CHECK (
    nullif(current_setting('app.customer_id', true), '') IS NULL
    OR "id" = nullif(current_setting('app.customer_id', true), '')::uuid
  );

CREATE POLICY "ticket_messages_portal_customer_scope" ON "ticket_messages" AS RESTRICTIVE FOR ALL
  USING (
    nullif(current_setting('app.customer_id', true), '') IS NULL
    OR EXISTS (
      SELECT 1 FROM "tickets" t
      WHERE t."id" = "ticket_messages"."ticket_id"
        AND t."customer_id" = nullif(current_setting('app.customer_id', true), '')::uuid
    )
  )
  WITH CHECK (
    nullif(current_setting('app.customer_id', true), '') IS NULL
    OR EXISTS (
      SELECT 1 FROM "tickets" t
      WHERE t."id" = "ticket_messages"."ticket_id"
        AND t."customer_id" = nullif(current_setting('app.customer_id', true), '')::uuid
    )
  );

CREATE POLICY "conversations_portal_customer_scope" ON "conversations" AS RESTRICTIVE FOR ALL
  USING (
    nullif(current_setting('app.customer_id', true), '') IS NULL
    OR "customer_id" = nullif(current_setting('app.customer_id', true), '')::uuid
  )
  WITH CHECK (
    nullif(current_setting('app.customer_id', true), '') IS NULL
    OR "customer_id" = nullif(current_setting('app.customer_id', true), '')::uuid
  );

CREATE POLICY "conversation_messages_portal_customer_scope" ON "conversation_messages" AS RESTRICTIVE FOR ALL
  USING (
    nullif(current_setting('app.customer_id', true), '') IS NULL
    OR EXISTS (
      SELECT 1 FROM "conversations" c
      WHERE c."id" = "conversation_messages"."conversation_id"
        AND c."customer_id" = nullif(current_setting('app.customer_id', true), '')::uuid
    )
  )
  WITH CHECK (
    nullif(current_setting('app.customer_id', true), '') IS NULL
    OR EXISTS (
      SELECT 1 FROM "conversations" c
      WHERE c."id" = "conversation_messages"."conversation_id"
        AND c."customer_id" = nullif(current_setting('app.customer_id', true), '')::uuid
    )
  );

CREATE POLICY "message_attachments_portal_customer_scope" ON "message_attachments" AS RESTRICTIVE FOR ALL
  USING (
    nullif(current_setting('app.customer_id', true), '') IS NULL
    OR EXISTS (
      SELECT 1 FROM "conversation_messages" m
      JOIN "conversations" c ON c."id" = m."conversation_id"
      WHERE m."id" = "message_attachments"."conversation_message_id"
        AND c."customer_id" = nullif(current_setting('app.customer_id', true), '')::uuid
    )
  )
  WITH CHECK (
    nullif(current_setting('app.customer_id', true), '') IS NULL
    OR EXISTS (
      SELECT 1 FROM "conversation_messages" m
      JOIN "conversations" c ON c."id" = m."conversation_id"
      WHERE m."id" = "message_attachments"."conversation_message_id"
        AND c."customer_id" = nullif(current_setting('app.customer_id', true), '')::uuid
    )
  );
