import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';

export interface PortalArticleRow {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  categoryId: string | null;
  categoryName: string | null;
  updatedAt: Date;
}

export interface PortalArticleDetail extends PortalArticleRow {
  content: string;
  locale: string;
}

/**
 * Published knowledge for the customer portal (docs/07-api.md, docs/09-ui-spec.md §10).
 *
 * Only a published translation is visible: an article that is a draft in the reader's language
 * stays invisible there, which is the whole point of keeping the state per language.
 */
@Injectable()
export class PortalKnowledgeService {
  constructor(private readonly prisma: PrismaService) {}

  private async publishedRows(tenant: TenantContext, locale: string) {
    // Strictly the reader's language: a language that is still a draft is not shown at all, so a
    // customer never lands on a half-translated article that looks published.
    const translations = await this.prisma.scoped.articleTranslation.findMany({
      where: {
        organizationId: tenant.organizationId,
        status: 'published',
        locale,
        article: { deletedAt: null, status: 'published' }
      },
      include: {
        article: { select: { id: true, slug: true, categoryId: true, updatedAt: true } }
      },
      orderBy: { publishedAt: 'desc' }
    });

    const byArticle = new Map<string, (typeof translations)[number]>();
    for (const translation of translations) {
      if (!byArticle.has(translation.articleId)) byArticle.set(translation.articleId, translation);
    }
    const categories = await this.prisma.scoped.knowledgeCategory.findMany({
      where: { organizationId: tenant.organizationId },
      select: { id: true, name: true }
    });
    const names = new Map(categories.map((category) => [category.id, category.name]));

    return [...byArticle.values()].map((translation) => ({
      id: translation.articleId,
      slug: translation.slug,
      title: translation.title,
      summary: translation.summary,
      categoryId: translation.article.categoryId,
      categoryName: translation.article.categoryId ? names.get(translation.article.categoryId) ?? null : null,
      updatedAt: translation.article.updatedAt
    }));
  }

  async list(tenant: TenantContext, locale: string): Promise<PortalArticleRow[]> {
    return this.publishedRows(tenant, locale);
  }

  async get(tenant: TenantContext, slug: string, locale: string): Promise<PortalArticleDetail> {
    const rows = await this.publishedRows(tenant, locale);
    const row = rows.find((candidate) => candidate.slug === slug);
    if (!row) throw new NotFoundException({ code: 'KB_ARTICLE_NOT_FOUND', message: 'Article not found' });

    const translation = await this.prisma.scoped.articleTranslation.findFirst({
      where: { organizationId: tenant.organizationId, articleId: row.id, slug, status: 'published' }
    });
    if (!translation) throw new NotFoundException({ code: 'KB_ARTICLE_NOT_FOUND', message: 'Article not found' });

    await this.prisma.scoped.knowledgeArticle.update({
      where: { id: row.id },
      data: { viewCount: { increment: 1 } }
    });

    return { ...row, content: translation.content, locale: translation.locale };
  }

  /** Whether the article helped, recorded against the portal user. */
  async feedback(
    tenant: TenantContext,
    slug: string,
    locale: string,
    input: { isHelpful: boolean; comment?: string | null }
  ): Promise<{ id: string }> {
    const article = await this.get(tenant, slug, locale);
    const translation = await this.prisma.scoped.articleTranslation.findFirst({
      where: { organizationId: tenant.organizationId, articleId: article.id, locale: article.locale }
    });
    const row = await this.prisma.scoped.articleFeedback.create({
      data: {
        organizationId: tenant.organizationId,
        articleId: article.id,
        translationId: translation?.id ?? null,
        userId: tenant.userId || null,
        isHelpful: input.isHelpful,
        comment: input.comment ?? null
      }
    });
    return { id: row.id };
  }
}
