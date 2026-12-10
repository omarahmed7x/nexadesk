CREATE TYPE "KnowledgeArticleStatus" AS ENUM ('draft', 'published', 'archived');
CREATE TYPE "ArticleTranslationStatus" AS ENUM ('draft', 'published');

-- Knowledge base (docs/03-database.md §4.8): categories, articles, per-language text,
-- reader feedback and tags. The per-language row is the publish switch, so an article can be
-- live in Arabic and still a draft in English.

CREATE TABLE "knowledge_categories" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "parent_id" UUID,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "knowledge_categories_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "knowledge_categories_organization_id_slug_key" ON "knowledge_categories"("organization_id", "slug");
CREATE INDEX "knowledge_categories_organization_id_parent_id_idx" ON "knowledge_categories"("organization_id", "parent_id");

CREATE TABLE "knowledge_articles" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "category_id" UUID,
    "author_membership_id" UUID,
    "slug" TEXT NOT NULL,
    "cover_file_id" UUID,
    "status" "KnowledgeArticleStatus" NOT NULL DEFAULT 'draft',
    "default_locale" TEXT NOT NULL DEFAULT 'ar',
    "published_at" TIMESTAMPTZ(6),
    "view_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),
    CONSTRAINT "knowledge_articles_pkey" PRIMARY KEY ("id")
);
-- A deleted article releases its slug for reuse, which is why this index is partial.
CREATE UNIQUE INDEX "knowledge_articles_slug_live_key" ON "knowledge_articles"("organization_id", "slug") WHERE "deleted_at" IS NULL;
CREATE INDEX "knowledge_articles_organization_id_status_published_at_idx" ON "knowledge_articles"("organization_id", "status", "published_at" DESC);
CREATE INDEX "knowledge_articles_category_id_idx" ON "knowledge_articles"("category_id");

CREATE TABLE "article_translations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "article_id" UUID NOT NULL,
    "locale" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "summary" TEXT,
    "content" TEXT NOT NULL,
    "status" "ArticleTranslationStatus" NOT NULL DEFAULT 'draft',
    "published_at" TIMESTAMPTZ(6),
    "seo_title" TEXT,
    "seo_description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "search_vector" tsvector GENERATED ALWAYS AS (
        to_tsvector('simple', coalesce("title", '') || ' ' || coalesce("summary", '') || ' ' || coalesce("content", ''))
    ) STORED,
    CONSTRAINT "article_translations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "article_translations_article_id_locale_key" ON "article_translations"("article_id", "locale");
CREATE UNIQUE INDEX "article_translations_organization_id_locale_slug_key" ON "article_translations"("organization_id", "locale", "slug");
CREATE INDEX "article_translations_search_vector_idx" ON "article_translations" USING GIN ("search_vector");

CREATE TABLE "article_feedback" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "article_id" UUID NOT NULL,
    "translation_id" UUID,
    "user_id" UUID,
    "is_helpful" BOOLEAN NOT NULL,
    "comment" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "article_feedback_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "article_feedback_article_id_created_at_idx" ON "article_feedback"("article_id", "created_at" DESC);

CREATE TABLE "knowledge_tags" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "knowledge_tags_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "knowledge_tags_organization_id_name_key" ON "knowledge_tags"("organization_id", "name");

CREATE TABLE "knowledge_article_tags" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "article_id" UUID NOT NULL,
    "tag_id" UUID NOT NULL,
    CONSTRAINT "knowledge_article_tags_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "knowledge_article_tags_article_id_tag_id_key" ON "knowledge_article_tags"("article_id", "tag_id");
CREATE INDEX "knowledge_article_tags_tag_id_idx" ON "knowledge_article_tags"("tag_id");

ALTER TABLE "knowledge_categories" ADD CONSTRAINT "knowledge_categories_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_categories" ADD CONSTRAINT "knowledge_categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "knowledge_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "knowledge_articles" ADD CONSTRAINT "knowledge_articles_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_articles" ADD CONSTRAINT "knowledge_articles_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "knowledge_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "knowledge_articles" ADD CONSTRAINT "knowledge_articles_cover_file_id_fkey" FOREIGN KEY ("cover_file_id") REFERENCES "stored_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "article_translations" ADD CONSTRAINT "article_translations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "article_translations" ADD CONSTRAINT "article_translations_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "knowledge_articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "article_feedback" ADD CONSTRAINT "article_feedback_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "article_feedback" ADD CONSTRAINT "article_feedback_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "knowledge_articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "article_feedback" ADD CONSTRAINT "article_feedback_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "knowledge_tags" ADD CONSTRAINT "knowledge_tags_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_article_tags" ADD CONSTRAINT "knowledge_article_tags_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_article_tags" ADD CONSTRAINT "knowledge_article_tags_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "knowledge_articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_article_tags" ADD CONSTRAINT "knowledge_article_tags_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "knowledge_tags"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "knowledge_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "knowledge_categories" FORCE ROW LEVEL SECURITY;
CREATE POLICY "knowledge_categories_tenant_isolation" ON "knowledge_categories"
  FOR ALL USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "knowledge_articles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "knowledge_articles" FORCE ROW LEVEL SECURITY;
CREATE POLICY "knowledge_articles_tenant_isolation" ON "knowledge_articles"
  FOR ALL USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "article_translations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "article_translations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "article_translations_tenant_isolation" ON "article_translations"
  FOR ALL USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "article_feedback" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "article_feedback" FORCE ROW LEVEL SECURITY;
CREATE POLICY "article_feedback_tenant_isolation" ON "article_feedback"
  FOR ALL USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "knowledge_tags" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "knowledge_tags" FORCE ROW LEVEL SECURITY;
CREATE POLICY "knowledge_tags_tenant_isolation" ON "knowledge_tags"
  FOR ALL USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);
ALTER TABLE "knowledge_article_tags" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "knowledge_article_tags" FORCE ROW LEVEL SECURITY;
CREATE POLICY "knowledge_article_tags_tenant_isolation" ON "knowledge_article_tags"
  FOR ALL USING ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.organization_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON "knowledge_categories", "knowledge_articles", "article_translations", "article_feedback", "knowledge_tags", "knowledge_article_tags" TO nexadesk_app;
