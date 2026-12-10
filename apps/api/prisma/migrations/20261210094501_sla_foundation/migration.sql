-- SLA foundation: the policy, the per-ticket tracking row and the breach record.
-- Every table carries the organization and the same policy the ticket tables use.
CREATE TYPE "SlaState" AS ENUM ('ok', 'at_risk', 'breached', 'met');
CREATE TYPE "SlaBreachType" AS ENUM ('first_response', 'resolution');

CREATE TABLE "sla_policies" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "priority" "TicketPriority" NOT NULL,
    "first_response_minutes" INTEGER NOT NULL,
    "resolution_minutes" INTEGER NOT NULL,
    "pause_on_pending" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "sla_policies_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sla_policies_organization_id_priority_key" ON "sla_policies"("organization_id", "priority");
CREATE INDEX "sla_policies_organization_id_is_active_idx" ON "sla_policies"("organization_id", "is_active");

CREATE TABLE "sla_tracking" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "sla_policy_id" UUID NOT NULL,
    "first_response_due_at" TIMESTAMPTZ(6) NOT NULL,
    "resolution_due_at" TIMESTAMPTZ(6) NOT NULL,
    "first_response_at" TIMESTAMPTZ(6),
    "resolved_at" TIMESTAMPTZ(6),
    "paused_at" TIMESTAMPTZ(6),
    "total_paused_seconds" INTEGER NOT NULL DEFAULT 0,
    "state" "SlaState" NOT NULL DEFAULT 'ok',
    "next_check_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "sla_tracking_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sla_tracking_ticket_id_key" ON "sla_tracking"("ticket_id");
CREATE INDEX "sla_tracking_organization_id_state_next_check_at_idx" ON "sla_tracking"("organization_id", "state", "next_check_at");
CREATE INDEX "sla_tracking_organization_id_resolution_due_at_idx" ON "sla_tracking"("organization_id", "resolution_due_at");

CREATE TABLE "sla_breaches" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "sla_tracking_id" UUID NOT NULL,
    "breach_type" "SlaBreachType" NOT NULL,
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "breached_at" TIMESTAMPTZ(6) NOT NULL,
    "minutes_over" INTEGER NOT NULL,
    "detected_by" TEXT NOT NULL DEFAULT 'sweep',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sla_breaches_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sla_breaches_ticket_id_breach_type_key" ON "sla_breaches"("ticket_id", "breach_type");
CREATE INDEX "sla_breaches_organization_id_breached_at_idx" ON "sla_breaches"("organization_id", "breached_at");

ALTER TABLE "sla_policies" ADD CONSTRAINT "sla_policies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sla_tracking" ADD CONSTRAINT "sla_tracking_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sla_tracking" ADD CONSTRAINT "sla_tracking_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sla_tracking" ADD CONSTRAINT "sla_tracking_sla_policy_id_fkey" FOREIGN KEY ("sla_policy_id") REFERENCES "sla_policies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sla_breaches" ADD CONSTRAINT "sla_breaches_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sla_breaches" ADD CONSTRAINT "sla_breaches_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sla_breaches" ADD CONSTRAINT "sla_breaches_sla_tracking_id_fkey" FOREIGN KEY ("sla_tracking_id") REFERENCES "sla_tracking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "sla_policies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sla_policies" FORCE ROW LEVEL SECURITY;
CREATE POLICY "sla_policies_tenant_isolation" ON "sla_policies"
  FOR ALL USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "sla_tracking" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sla_tracking" FORCE ROW LEVEL SECURITY;
CREATE POLICY "sla_tracking_tenant_isolation" ON "sla_tracking"
  FOR ALL USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "sla_breaches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sla_breaches" FORCE ROW LEVEL SECURITY;
CREATE POLICY "sla_breaches_tenant_isolation" ON "sla_breaches"
  FOR ALL USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON "sla_policies", "sla_tracking", "sla_breaches" TO nexadesk_app;
