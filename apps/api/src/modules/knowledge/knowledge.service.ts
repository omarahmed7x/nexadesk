import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { TenantContext } from '../../database/tenant-context';
import { PrismaService } from '../../database/prisma.service';

export interface CategoryRow {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface TranslationRow {
  id: string;
  locale: string;
  title: string;
  slug: string;
  summary: string | null;
  content: string;
  status: 'draft' | 'published';
  publishedAt: Date | null;
}

export interface ArticleRow {
  id: string;
  slug: string;
  categoryId: string | null;
  status: 'draft' | 'published' | 'archived';
  defaultLocale: string;
  publishedAt: Date | null;
  viewCount: number;
  updatedAt: Date;
  translations: TranslationRow[];
}

const slugify = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'article';

/**
 * The knowledge base (docs/07-api.md, docs/03-database.md §4.8).
 *
 * The publish switch is the translation, not the article: an article can be live in Arabic and a
 * draft in English, which is what the spec asks for and why the two states are kept apart.
 */
@Injectable()
export class KnowledgeService {
  constructor(private readonly prisma: PrismaService) {}

  private toArticle(row: {
    id: string;
    slug: string;
    categoryId: string | null;
    status: 'draft' | 'published' | 'archived';
    defaultLocale: string;
    publishedAt: Date | null;
    viewCount: number;
    updatedAt: Date;
    translations: Array<{
      id: string;
      locale: string;
      title: string;
      slug: string;
      summary: string | null;
      content: string;
      status: 'draft' | 'published';
      publishedAt: Date | null;
    }>;
  }): ArticleRow {
    return {
      id: row.id,
      slug: row.slug,
      categoryId: row.categoryId,
      status: row.status,
      defaultLocale: row.defaultLocale,
      publishedAt: row.publishedAt,
      viewCount: row.viewCount,
      updatedAt: row.updatedAt,
      translations: row.translations.map((translation) => ({
        id: translation.id,
        locale: translation.locale,
        title: translation.title,
        slug: translation.slug,
        summary: translation.summary,
        content: translation.content,
        status: translation.status,
        publishedAt: translation.publishedAt
      }))
    };
  }

  async listCategories(tenant: TenantContext): Promise<CategoryRow[]> {
    const rows = await this.prisma.scoped.knowledgeCategory.findMany({
      where: { organizationId: tenant.organizationId },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }]
    });
    return rows.map((row) => ({
      id: row.id,
      parentId: row.parentId,
      name: row.name,
      slug: row.slug,
      description: row.description,
      sortOrder: row.sortOrder,
      isActive: row.isActive
    }));
  }

  async createCategory(
    tenant: TenantContext,
    input: { name: string; description?: string | null; parentId?: string | null }
  ): Promise<CategoryRow> {
    if (input.parentId) {
      const parent = await this.prisma.scoped.knowledgeCategory.findFirst({
        where: { id: input.parentId, organizationId: tenant.organizationId }
      });
      if (!parent) throw new BadRequestException({ code: 'KB_PARENT_NOT_FOUND', message: 'Parent category not found' });
    }
    const slug = slugify(input.name);
    const clash = await this.prisma.scoped.knowledgeCategory.findFirst({
      where: { organizationId: tenant.organizationId, slug }
    });
    if (clash) throw new ConflictException({ code: 'KB_CATEGORY_EXISTS', message: 'A category with this name exists' });

    const row = await this.prisma.scoped.knowledgeCategory.create({
      data: {
        organizationId: tenant.organizationId,
        name: input.name,
        slug,
        description: input.description ?? null,
        parentId: input.parentId ?? null
      }
    });
    return {
      id: row.id,
      parentId: row.parentId,
      name: row.name,
      slug: row.slug,
      description: row.description,
      sortOrder: row.sortOrder,
      isActive: row.isActive
    };
  }

  async listArticles(
    tenant: TenantContext,
    filter: { status?: 'draft' | 'published' | 'archived'; locale?: string }
  ): Promise<ArticleRow[]> {
    const rows = await this.prisma.scoped.knowledgeArticle.findMany({
      where: {
        organizationId: tenant.organizationId,
        deletedAt: null,
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.locale ? { translations: { some: { locale: filter.locale } } } : {})
      },
      orderBy: [{ updatedAt: 'desc' }],
      include: { translations: { orderBy: { locale: 'asc' } } }
    });
    return rows.map((row) => this.toArticle(row));
  }

  async getArticle(tenant: TenantContext, id: string): Promise<ArticleRow> {
    const row = await this.prisma.scoped.knowledgeArticle.findFirst({
      where: { id, organizationId: tenant.organizationId, deletedAt: null },
      include: { translations: { orderBy: { locale: 'asc' } } }
    });
    if (!row) throw new NotFoundException({ code: 'KB_ARTICLE_NOT_FOUND', message: 'Article not found' });
    return this.toArticle(row);
  }

  async createArticle(
    tenant: TenantContext,
    input: {
      title: string;
      content: string;
      locale: string;
      summary?: string | null;
      categoryId?: string | null;
      slug?: string;
      defaultLocale?: string;
    }
  ): Promise<ArticleRow> {
    if (input.categoryId) {
      const category = await this.prisma.scoped.knowledgeCategory.findFirst({
        where: { id: input.categoryId, organizationId: tenant.organizationId }
      });
      if (!category) throw new BadRequestException({ code: 'KB_CATEGORY_NOT_FOUND', message: 'Category not found' });
    }
    const slug = slugify(input.slug ?? input.title);
    const clash = await this.prisma.scoped.knowledgeArticle.findFirst({
      where: { organizationId: tenant.organizationId, slug, deletedAt: null }
    });
    if (clash) throw new ConflictException({ code: 'KB_ARTICLE_EXISTS', message: 'An article with this slug exists' });

    const created = await this.prisma.scoped.knowledgeArticle.create({
      data: {
        organizationId: tenant.organizationId,
        slug,
        categoryId: input.categoryId ?? null,
        defaultLocale: input.defaultLocale ?? input.locale,
        translations: {
          create: {
            organizationId: tenant.organizationId,
            locale: input.locale,
            title: input.title,
            slug,
            summary: input.summary ?? null,
            content: input.content
          }
        }
      },
      include: { translations: true }
    });
    return this.toArticle(created);
  }

  /** Editing a language: the article row is created here when the language is new. */
  async upsertTranslation(
    tenant: TenantContext,
    id: string,
    input: { locale: string; title: string; content: string; summary?: string | null; slug?: string }
  ): Promise<ArticleRow> {
    const article = await this.prisma.scoped.knowledgeArticle.findFirst({
      where: { id, organizationId: tenant.organizationId, deletedAt: null }
    });
    if (!article) throw new NotFoundException({ code: 'KB_ARTICLE_NOT_FOUND', message: 'Article not found' });

    const slug = slugify(input.slug ?? input.title);
    const clash = await this.prisma.scoped.articleTranslation.findFirst({
      where: { organizationId: tenant.organizationId, locale: input.locale, slug, articleId: { not: id } }
    });
    if (clash) throw new ConflictException({ code: 'KB_TRANSLATION_EXISTS', message: 'This slug is taken in that language' });

    await this.prisma.scoped.articleTranslation.upsert({
      where: { articleId_locale: { articleId: id, locale: input.locale } },
      create: {
        organizationId: tenant.organizationId,
        articleId: id,
        locale: input.locale,
        title: input.title,
        slug,
        summary: input.summary ?? null,
        content: input.content
      },
      update: { title: input.title, slug, summary: input.summary ?? null, content: input.content }
    });
    return this.getArticle(tenant, id);
  }

  async updateArticle(
    tenant: TenantContext,
    id: string,
    input: { categoryId?: string | null; status?: 'draft' | 'published' | 'archived' }
  ): Promise<ArticleRow> {
    const article = await this.prisma.scoped.knowledgeArticle.findFirst({
      where: { id, organizationId: tenant.organizationId, deletedAt: null }
    });
    if (!article) throw new NotFoundException({ code: 'KB_ARTICLE_NOT_FOUND', message: 'Article not found' });

    await this.prisma.scoped.knowledgeArticle.update({
      where: { id },
      data: {
        ...(input.categoryId === undefined ? {} : { categoryId: input.categoryId }),
        ...(input.status === undefined ? {} : { status: input.status })
      }
    });
    return this.getArticle(tenant, id);
  }

  /**
   * Publishing is per language: the article turns live when its first language goes live, and its
   * publishedAt is stamped once so the list keeps a stable order.
   */
  async publish(tenant: TenantContext, id: string, locale: string): Promise<ArticleRow> {
    const article = await this.prisma.scoped.knowledgeArticle.findFirst({
      where: { id, organizationId: tenant.organizationId, deletedAt: null }
    });
    if (!article) throw new NotFoundException({ code: 'KB_ARTICLE_NOT_FOUND', message: 'Article not found' });

    const translation = await this.prisma.scoped.articleTranslation.findFirst({
      where: { articleId: id, locale, organizationId: tenant.organizationId }
    });
    if (!translation) throw new NotFoundException({ code: 'KB_TRANSLATION_NOT_FOUND', message: 'That language is not written yet' });

    const now = new Date();
    await this.prisma.scoped.articleTranslation.update({
      where: { id: translation.id },
      data: { status: 'published', publishedAt: translation.publishedAt ?? now }
    });
    await this.prisma.scoped.knowledgeArticle.update({
      where: { id },
      data: { status: 'published', publishedAt: article.publishedAt ?? now }
    });
    return this.getArticle(tenant, id);
  }

  async softDelete(tenant: TenantContext, id: string): Promise<{ removed: true }> {
    const article = await this.prisma.scoped.knowledgeArticle.findFirst({
      where: { id, organizationId: tenant.organizationId, deletedAt: null }
    });
    if (!article) throw new NotFoundException({ code: 'KB_ARTICLE_NOT_FOUND', message: 'Article not found' });

    // The article and its language rows are kept, but their slugs are released so the same title
    // can be written again: a translation slug is unique per organization and language, and a
    // soft-deleted row would otherwise hold the name forever.
    const released = `${article.slug}-deleted-${id.slice(0, 8)}`;
    const translations = await this.prisma.scoped.articleTranslation.findMany({
      where: { articleId: id, organizationId: tenant.organizationId },
      select: { id: true, locale: true }
    });
    for (const translation of translations) {
      await this.prisma.scoped.articleTranslation.update({
        where: { id: translation.id },
        data: { slug: `${released}-${translation.locale}` }
      });
    }
    await this.prisma.scoped.knowledgeArticle.update({
      where: { id },
      data: { deletedAt: new Date(), slug: released }
    });
    return { removed: true };
  }

  async addFeedback(
    tenant: TenantContext,
    id: string,
    input: { isHelpful: boolean; comment?: string | null; locale?: string }
  ): Promise<{ id: string }> {
    const article = await this.prisma.scoped.knowledgeArticle.findFirst({
      where: { id, organizationId: tenant.organizationId, deletedAt: null }
    });
    if (!article) throw new NotFoundException({ code: 'KB_ARTICLE_NOT_FOUND', message: 'Article not found' });

    const translation = input.locale
      ? await this.prisma.scoped.articleTranslation.findFirst({
          where: { articleId: id, locale: input.locale, organizationId: tenant.organizationId }
        })
      : null;

    const row = await this.prisma.scoped.articleFeedback.create({
      data: {
        organizationId: tenant.organizationId,
        articleId: id,
        translationId: translation?.id ?? null,
        userId: tenant.userId || null,
        isHelpful: input.isHelpful,
        comment: input.comment ?? null
      }
    });
    return { id: row.id };
  }
}
