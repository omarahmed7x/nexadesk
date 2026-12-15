-- Saved ticket filters: one row per member per named view (docs/01 TKT-06).
--
-- The policy is created in the same migration as the table, so there is no moment where the
-- table exists without isolation (the rule every tenant table follows since phase 3).

CREATE TABLE "saved_ticket_filters" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "query" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "saved_ticket_filters_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "saved_ticket_filters_organization_id_membership_id_name_key"
  ON "saved_ticket_filters"("organization_id", "membership_id", "name");
CREATE INDEX "saved_ticket_filters_organization_id_membership_id_idx"
  ON "saved_ticket_filters"("organization_id", "membership_id");

ALTER TABLE "saved_ticket_filters"
  ADD CONSTRAINT "saved_ticket_filters_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "saved_ticket_filters"
  ADD CONSTRAINT "saved_ticket_filters_membership_id_fkey"
  FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "saved_ticket_filters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "saved_ticket_filters" FORCE ROW LEVEL SECURITY;
CREATE POLICY "saved_ticket_filters_tenant_isolation" ON "saved_ticket_filters"
  FOR ALL
  USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);

-- The runtime role is granted only when it exists, so a differently named install is not a
-- failed migration: the operator grants their own role (README, "Grant the runtime role").
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexadesk_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "saved_ticket_filters" TO nexadesk_app;
  END IF;
END $$;
