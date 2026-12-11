-- Member ↔ department (docs/05-permissions.md §3 Data Scope).
--
-- The ticket scope the documentation describes ("assigned to me, plus unassigned in my
-- departments") could not be implemented because nothing linked a membership to a department:
-- the only link was departments.manager_membership_id, which covers one manager per department.
--
-- One row per membership per department, so a member can belong to several departments.
-- The unique constraint stops the duplicate relationship. Both foreign keys cascade on delete,
-- so removing a member or a department leaves no orphan row behind.
--
-- Additive only: nothing existing is altered or renamed.

CREATE TABLE "membership_departments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "membership_departments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "membership_departments_membership_id_department_id_key"
  ON "membership_departments"("membership_id", "department_id");
CREATE INDEX "membership_departments_organization_id_idx" ON "membership_departments"("organization_id");
CREATE INDEX "membership_departments_department_id_idx" ON "membership_departments"("department_id");

ALTER TABLE "membership_departments" ADD CONSTRAINT "membership_departments_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "membership_departments" ADD CONSTRAINT "membership_departments_membership_id_fkey"
  FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "membership_departments" ADD CONSTRAINT "membership_departments_department_id_fkey"
  FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "membership_departments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "membership_departments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "membership_departments_tenant_isolation" ON "membership_departments"
  FOR ALL USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON "membership_departments" TO nexadesk_app;
