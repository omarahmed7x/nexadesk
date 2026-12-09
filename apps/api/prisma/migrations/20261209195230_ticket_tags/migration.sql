-- CreateTable
CREATE TABLE "ticket_tags" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ticket_tags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ticket_tag_links" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "tag_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ticket_tag_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ticket_tags_organization_id_idx" ON "ticket_tags"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "ticket_tags_organization_id_name_key" ON "ticket_tags"("organization_id", "name");

-- CreateIndex
CREATE INDEX "ticket_tag_links_tag_id_idx" ON "ticket_tag_links"("tag_id");

-- CreateIndex
CREATE INDEX "ticket_tag_links_organization_id_tag_id_idx" ON "ticket_tag_links"("organization_id", "tag_id");

-- CreateIndex
CREATE UNIQUE INDEX "ticket_tag_links_ticket_id_tag_id_key" ON "ticket_tag_links"("ticket_id", "tag_id");

-- AddForeignKey
ALTER TABLE "ticket_tags" ADD CONSTRAINT "ticket_tags_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_tag_links" ADD CONSTRAINT "ticket_tag_links_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_tag_links" ADD CONSTRAINT "ticket_tag_links_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_tag_links" ADD CONSTRAINT "ticket_tag_links_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "ticket_tags"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Tags are tenant data like everything else: the policy is created with the table.
ALTER TABLE "ticket_tags" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ticket_tags" FORCE ROW LEVEL SECURITY;
CREATE POLICY "ticket_tags_tenant_isolation" ON "ticket_tags"
  FOR ALL
  USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "ticket_tag_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ticket_tag_links" FORCE ROW LEVEL SECURITY;
CREATE POLICY "ticket_tag_links_tenant_isolation" ON "ticket_tag_links"
  FOR ALL
  USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON "ticket_tags", "ticket_tag_links" TO nexadesk_app;
