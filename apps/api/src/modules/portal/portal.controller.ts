import { Body, Controller, Get, HttpCode, Param, Post, Req, Res, Query } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { RequireAuth } from '../../common/decorators/require-permissions.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { PORTAL_ACCESS_COOKIE } from '../auth/guards/jwt-auth.guard';
import { PortalScope } from '../../common/decorators/portal-scope.decorator';
import { PortalAuthService, type PortalSession } from './portal-auth.service';
import { PortalTicketsService, type PortalTicketDetail, type PortalTicketRow } from './portal-tickets.service';
import { PortalKnowledgeService, type PortalArticleDetail, type PortalArticleRow } from './portal-knowledge.service';
import { PortalService, type PortalInviteResult } from './portal.service';
import { CsatService, type CsatRow } from '../csat/csat.service';
import { RateLimitService } from '../../common/rate-limit.service';

const customerParamsSchema = z.object({ id: z.string().uuid() });
const PORTAL_REFRESH_COOKIE = 'nexadesk_prt';
const acceptSchema = z.object({
  token: z.string().min(20).max(200),
  password: z.string().min(10).max(200)
});
const createTicketSchema = z.object({
  subject: z.string().min(3).max(200),
  description: z.string().min(1).max(5000)
});
const rateSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().max(2000).nullish()
});
const replySchema = z.object({ body: z.string().min(1).max(5000) });
const feedbackSchema = z.object({
  isHelpful: z.boolean(),
  comment: z.string().trim().max(2000).nullish()
});
const ticketParamsSchema = z.object({ id: z.string().uuid() });
const resetRequestSchema = z.object({ email: z.string().email().max(200) });
const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(200)
});

@ApiTags('portal')
@Controller()
export class PortalController {
  constructor(
    private readonly portal: PortalService,
    private readonly auth: PortalAuthService,
    private readonly tickets: PortalTicketsService,
    private readonly knowledge: PortalKnowledgeService,
    private readonly csat: CsatService,
    private readonly rateLimit: RateLimitService
  ) {}

  /** Invites the customer to a real portal account; the link is mailed, never returned. */
  @Post('customers/:id/portal/invite')
  @HttpCode(200)
  @RequirePermissions('customers.update')
  invite(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(customerParamsSchema)) params: { id: string }
  ): Promise<PortalInviteResult> {
    return this.portal.invite(tenant, params.id);
  }

  @RequirePermissions('customers.view')
  @Get('customers/:id/portal')
  portalStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(customerParamsSchema)) params: { id: string }
  ) {
    return this.portal.status(tenant, params.id);
  }

  @RequirePermissions('customers.update')
  @Post('customers/:id/portal/revoke')
  @HttpCode(200)
  revoke(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(customerParamsSchema)) params: { id: string }
  ): Promise<{ linked: false }> {
    return this.portal.revoke(tenant, params.id);
  }

  /** Public: the customer sets their password from the mailed link. */
  @Public()
  @Post('portal/accept')
  @HttpCode(200)
  accept(@Body(new ZodValidationPipe(acceptSchema)) body: { token: string; password: string }): Promise<{ email: string }> {
    return this.portal.accept(body);
  }

  /** Public: asks for a reset link. The answer never says whether the address has an account. */
  @Public()
  @Post('portal/password-reset')
  @HttpCode(200)
  async requestPasswordReset(
    @Body(new ZodValidationPipe(resetRequestSchema)) body: { email: string },
    @Req() request: Request
  ): Promise<{ requested: true }> {
    // Two buckets, because the two ways to abuse this are different: flooding one mailbox, and
    // walking a list of mailboxes from one machine.
    this.rateLimit.enforce(
      await this.rateLimit.consume('PORTAL_RESET_IP', request.ip ?? 'unknown', { limit: 30, windowSeconds: 3600 }),
      'PORTAL_RESET_RATE_LIMITED'
    );
    this.rateLimit.enforce(
      await this.rateLimit.consume('PORTAL_RESET_EMAIL', RateLimitService.hashKey(body.email), {
        limit: 5,
        windowSeconds: 3600
      }),
      'PORTAL_RESET_RATE_LIMITED'
    );
    return this.portal.requestPasswordReset(body);
  }

  /** Public: finishes the reset with the mailed token and a new password. */
  @Public()
  @Post('portal/password-reset/confirm')
  @HttpCode(200)
  async confirmPasswordReset(
    @Body(new ZodValidationPipe(acceptSchema)) body: { token: string; password: string },
    @Req() request: Request
  ): Promise<{ email: string }> {
    // Guessing tokens is the other way in, so the confirm endpoint counts per client address.
    this.rateLimit.enforce(
      await this.rateLimit.consume('PORTAL_RESET_CONFIRM_IP', request.ip ?? 'unknown', { limit: 20, windowSeconds: 3600 }),
      'PORTAL_RESET_CONFIRM_RATE_LIMITED'
    );
    return this.portal.confirmPasswordReset(body);
  }

  /** Public: sign-in for a customer's portal account. */
  @Public()
  @Post('portal/login')
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(loginSchema)) body: { email: string; password: string },
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ): Promise<PortalSession> {
    const session = await this.auth.login(body, {
      ip: request.ip,
      userAgent: request.headers['user-agent'] ?? undefined
    });
    // A portal cookie of its own, so signing in to the portal does not replace a team session
    // in the same browser and the other way round.
    const options = {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: process.env.COOKIE_SECURE === 'true',
      path: '/'
    };
    response.cookie(PORTAL_ACCESS_COOKIE, session.accessToken, { ...options, maxAge: 15 * 60 * 1000 });
    response.cookie(PORTAL_REFRESH_COOKIE, session.refreshToken, { ...options, maxAge: 7 * 24 * 60 * 60 * 1000 });
    return session;
  }

  @PortalScope()
  @RequireAuth()
  @Get('portal/me')
  me(@CurrentTenant() tenant: TenantContext) {
    return this.auth.me(tenant);
  }

  @PortalScope()
  @RequirePermissions('portal.tickets.view.own')
  @Get('portal/tickets')
  listTickets(@CurrentTenant() tenant: TenantContext): Promise<PortalTicketRow[]> {
    return this.tickets.list(tenant);
  }

  @PortalScope()
  @RequirePermissions('portal.tickets.create')
  @Post('portal/tickets')
  createTicket(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(createTicketSchema)) body: { subject: string; description: string }
  ): Promise<PortalTicketRow> {
    return this.tickets.create(tenant, body);
  }

  @PortalScope()
  @RequirePermissions('portal.tickets.view.own')
  @Get('portal/tickets/:id')
  getTicket(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(ticketParamsSchema)) params: { id: string }
  ): Promise<PortalTicketDetail> {
    return this.tickets.get(tenant, params.id);
  }

  @PortalScope()
  @RequirePermissions('portal.tickets.reply')
  @Post('portal/tickets/:id/messages')
  @HttpCode(201)
  reply(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(ticketParamsSchema)) params: { id: string },
    @Body(new ZodValidationPipe(replySchema)) body: { body: string }
  ): Promise<{ id: string; createdAt: Date }> {
    return this.tickets.reply(tenant, params.id, body.body);
  }

  @PortalScope()
  @RequirePermissions('portal.tickets.view.own')
  @Get('portal/tickets/:id/rating')
  rating(@CurrentTenant() tenant: TenantContext, @Param(new ZodValidationPipe(ticketParamsSchema)) params: { id: string }): Promise<CsatRow> {
    return this.csat.forTicket(tenant, params.id);
  }

  /** One rating per ticket, only on a resolved ticket of the customer's own (docs/06 §6). */
  @PortalScope()
  @RequirePermissions('portal.csat.submit')
  @Post('portal/tickets/:id/rate')
  @HttpCode(201)
  rate(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(ticketParamsSchema)) params: { id: string },
    @Body(new ZodValidationPipe(rateSchema)) body: { rating: number; comment?: string | null }
  ): Promise<CsatRow> {
    return this.csat.submit(tenant, params.id, body);
  }

  @PortalScope()
  @RequirePermissions('portal.knowledge.view')
  @Get('portal/knowledge')
  knowledgeArticles(
    @CurrentTenant() tenant: TenantContext,
    @Query('locale') locale?: string
  ): Promise<PortalArticleRow[]> {
    return this.knowledge.list(tenant, locale ?? 'ar');
  }

  @PortalScope()
  @RequirePermissions('portal.knowledge.view')
  @Get('portal/knowledge/:slug')
  knowledgeArticle(
    @CurrentTenant() tenant: TenantContext,
    @Param('slug') slug: string,
    @Query('locale') locale?: string
  ): Promise<PortalArticleDetail> {
    return this.knowledge.get(tenant, slug, locale ?? 'ar');
  }

  @PortalScope()
  @RequirePermissions('portal.knowledge.view')
  @Post('portal/knowledge/:slug/feedback')
  @HttpCode(201)
  knowledgeFeedback(
    @CurrentTenant() tenant: TenantContext,
    @Param('slug') slug: string,
    @Query('locale') locale: string | undefined,
    @Body(new ZodValidationPipe(feedbackSchema)) body: { isHelpful: boolean; comment?: string | null }
  ): Promise<{ id: string }> {
    return this.knowledge.feedback(tenant, slug, locale ?? 'ar', body);
  }

  @PortalScope()
  @RequireAuth()
  @Post('portal/logout')
  @HttpCode(204)
  async logout(
    @CurrentTenant() tenant: TenantContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<void> {
    await this.auth.logout(tenant);
    const options = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.COOKIE_SECURE === 'true', path: '/' };
    response.clearCookie(PORTAL_ACCESS_COOKIE, options);
    response.clearCookie(PORTAL_REFRESH_COOKIE, options);
  }
}
