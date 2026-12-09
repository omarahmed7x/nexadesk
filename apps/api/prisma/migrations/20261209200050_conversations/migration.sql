-- CreateEnum
CREATE TYPE "ConversationStatus" AS ENUM ('open', 'closed', 'archived');

-- CreateEnum
CREATE TYPE "ConversationChannel" AS ENUM ('web', 'email', 'chat', 'whatsapp', 'api');

-- CreateEnum
CREATE TYPE "ConversationParticipantType" AS ENUM ('membership', 'customer');

-- CreateEnum
CREATE TYPE "ConversationMessageSenderType" AS ENUM ('membership', 'customer', 'system');

-- CreateEnum
CREATE TYPE "ConversationMessageType" AS ENUM ('text', 'system');

-- CreateTable
CREATE TABLE "conversations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "subject" TEXT,
    "ticket_id" UUID,
    "customer_id" UUID,
    "assigned_membership_id" UUID,
    "created_by_membership_id" UUID,
    "status" "ConversationStatus" NOT NULL DEFAULT 'open',
    "channel" "ConversationChannel" NOT NULL DEFAULT 'web',
    "last_message_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversation_participants" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "participant_type" "ConversationParticipantType" NOT NULL,
    "membership_id" UUID,
    "customer_id" UUID,
    "joined_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "left_at" TIMESTAMPTZ(6),

    CONSTRAINT "conversation_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversation_messages" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "sender_type" "ConversationMessageSenderType" NOT NULL,
    "sender_membership_id" UUID,
    "sender_customer_id" UUID,
    "body" TEXT NOT NULL,
    "message_type" "ConversationMessageType" NOT NULL DEFAULT 'text',
    "client_message_id" TEXT,
    "edited_at" TIMESTAMPTZ(6),
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversation_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversation_read_states" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "last_read_message_id" UUID,
    "unread_count" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "conversation_read_states_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "conversations_organization_id_status_last_message_at_idx" ON "conversations"("organization_id", "status", "last_message_at");

-- CreateIndex
CREATE INDEX "conversations_customer_id_idx" ON "conversations"("customer_id");

-- CreateIndex
CREATE INDEX "conversations_ticket_id_idx" ON "conversations"("ticket_id");

-- CreateIndex
CREATE INDEX "conversation_participants_organization_id_conversation_id_idx" ON "conversation_participants"("organization_id", "conversation_id");

-- CreateIndex
CREATE INDEX "conversation_participants_membership_id_idx" ON "conversation_participants"("membership_id");

-- CreateIndex
CREATE INDEX "conversation_participants_customer_id_idx" ON "conversation_participants"("customer_id");

-- CreateIndex
CREATE INDEX "conversation_messages_conversation_id_created_at_idx" ON "conversation_messages"("conversation_id", "created_at");

-- CreateIndex
CREATE INDEX "conversation_messages_organization_id_created_at_idx" ON "conversation_messages"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "conversation_messages_conversation_id_client_message_id_key" ON "conversation_messages"("conversation_id", "client_message_id");

-- CreateIndex
CREATE INDEX "conversation_read_states_user_id_unread_count_idx" ON "conversation_read_states"("user_id", "unread_count");

-- CreateIndex
CREATE UNIQUE INDEX "conversation_read_states_conversation_id_user_id_key" ON "conversation_read_states"("conversation_id", "user_id");

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_read_states" ADD CONSTRAINT "conversation_read_states_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_read_states" ADD CONSTRAINT "conversation_read_states_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One participant row per member and one per customer; Prisma cannot express a partial
-- unique index, so the rule that keeps a conversation from listing the same person twice
-- lives here (docs/03-database.md §4.6).
CREATE UNIQUE INDEX "conversation_participants_membership_unique"
  ON "conversation_participants" ("conversation_id", "membership_id")
  WHERE "membership_id" IS NOT NULL;

CREATE UNIQUE INDEX "conversation_participants_customer_unique"
  ON "conversation_participants" ("conversation_id", "customer_id")
  WHERE "customer_id" IS NOT NULL;

-- Row-level security for every conversation table, in the migration that creates them
-- (docs/12-rls-coverage.md, decision D-03).
ALTER TABLE "conversations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "conversations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "conversations_tenant_isolation" ON "conversations"
  FOR ALL
  USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "conversation_participants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "conversation_participants" FORCE ROW LEVEL SECURITY;
CREATE POLICY "conversation_participants_tenant_isolation" ON "conversation_participants"
  FOR ALL
  USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "conversation_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "conversation_messages" FORCE ROW LEVEL SECURITY;
CREATE POLICY "conversation_messages_tenant_isolation" ON "conversation_messages"
  FOR ALL
  USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "conversation_read_states" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "conversation_read_states" FORCE ROW LEVEL SECURITY;
CREATE POLICY "conversation_read_states_tenant_isolation" ON "conversation_read_states"
  FOR ALL
  USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON "conversations", "conversation_participants", "conversation_messages", "conversation_read_states" TO nexadesk_app;
