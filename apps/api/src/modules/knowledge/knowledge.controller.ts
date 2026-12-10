import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { KnowledgeService, type ArticleRow, type CategoryRow } from './knowledge.service';

const idSchema = z.object({ id: z.string().uuid() });
const locale = z.string().trim().min(2).max(10);
const createCategorySchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).nullish(),
  parentId: z.string().uuid().nullish()
});
const listArticlesSchema = z.object({
  status: z.enum(['draft', 'published', 'archived']).optional(),
  locale: locale.optional()
});
const createArticleSchema = z.object({
  title: z.string().trim().min(3).max(200),
  content: z.string().trim().min(1).max(200_000),
  locale,
  summary: z.string().trim().max(500).nullish(),
  categoryId: z.string().uuid().nullish(),
  slug: z.string().trim().min(1).max(120).optional(),
  defaultLocale: locale.optional()
});
const translationSchema = z.object({
  locale,
  title: z.string().trim().min(3).max(200),
  content: z.string().trim().min(1).max(200_000),
  summary: z.string().trim().max(500).nullish(),
  slug: z.string().trim().min(1).max(120).optional()
});
const updateArticleSchema = z
  .object({
    categoryId: z.string().uuid().nullish(),
    status: z.enum(['draft', 'published', 'archived']).optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Nothing to change' });
const publishSchema = z.object({ locale });
const feedbackSchema = z.object({
  isHelpful: z.boolean(),
  comment: z.string().trim().max(2000).nullish(),
  locale: locale.optional()
});

@ApiTags('knowledge')
@Controller('knowledge')
export class KnowledgeController {
  constructor(private readonly knowledge: KnowledgeService) {}

  @Get('categories')
  @RequirePermissions('knowledge.view')
  @ApiOperation({ summary: 'Knowledge categories of the organization' })
  categories(@CurrentTenant() tenant: TenantContext): Promise<CategoryRow[]> {
    return this.knowledge.listCategories(tenant);
  }

  @Post('categories')
  @RequirePermissions('knowledge.create')
  @ApiOperation({ summary: 'Create a knowledge category' })
  createCategory(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(createCategorySchema))
    body: { name: string; description?: string | null; parentId?: string | null }
  ): Promise<CategoryRow> {
    return this.knowledge.createCategory(tenant, body);
  }

  @Get('articles')
  @RequirePermissions('knowledge.view')
  @ApiOperation({ summary: 'Articles, newest edit first' })
  articles(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(listArticlesSchema)) query: { status?: 'draft' | 'published' | 'archived'; locale?: string }
  ): Promise<ArticleRow[]> {
    return this.knowledge.listArticles(tenant, query);
  }

  @Post('articles')
  @RequirePermissions('knowledge.create')
  @ApiOperation({ summary: 'Create an article with its first language' })
  createArticle(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(createArticleSchema))
    body: {
      title: string;
      content: string;
      locale: string;
      summary?: string | null;
      categoryId?: string | null;
      slug?: string;
      defaultLocale?: string;
    }
  ): Promise<ArticleRow> {
    return this.knowledge.createArticle(tenant, body);
  }

  @Get('articles/:id')
  @RequirePermissions('knowledge.view')
  @ApiOperation({ summary: 'One article with every language' })
  article(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<ArticleRow> {
    return this.knowledge.getArticle(tenant, params.id);
  }

  @Patch('articles/:id')
  @RequirePermissions('knowledge.update')
  @ApiOperation({ summary: 'Move an article to another category or change its overall state' })
  updateArticle(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(updateArticleSchema))
    body: { categoryId?: string | null; status?: 'draft' | 'published' | 'archived' }
  ): Promise<ArticleRow> {
    return this.knowledge.updateArticle(tenant, params.id, body);
  }

  @Patch('articles/:id/translations')
  @RequirePermissions('knowledge.update')
  @ApiOperation({ summary: 'Write or replace one language of an article' })
  upsertTranslation(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(translationSchema))
    body: { locale: string; title: string; content: string; summary?: string | null; slug?: string }
  ): Promise<ArticleRow> {
    return this.knowledge.upsertTranslation(tenant, params.id, body);
  }

  @Post('articles/:id/publish')
  @HttpCode(200)
  @RequirePermissions('knowledge.publish')
  @ApiOperation({ summary: 'Publish one language of an article' })
  publish(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(publishSchema)) body: { locale: string }
  ): Promise<ArticleRow> {
    return this.knowledge.publish(tenant, params.id, body.locale);
  }

  @Post('articles/:id/feedback')
  @HttpCode(201)
  @RequirePermissions('knowledge.feedback')
  @ApiOperation({ summary: 'Record whether an article helped' })
  feedback(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(feedbackSchema)) body: { isHelpful: boolean; comment?: string | null; locale?: string }
  ): Promise<{ id: string }> {
    return this.knowledge.addFeedback(tenant, params.id, body);
  }

  @Delete('articles/:id')
  @RequirePermissions('knowledge.delete')
  @ApiOperation({ summary: 'Soft-delete an article' })
  remove(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<{ removed: true }> {
    return this.knowledge.softDelete(tenant, params.id);
  }
}
