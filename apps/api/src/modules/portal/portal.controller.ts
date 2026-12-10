import { Body, Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { RequireAuth } from '../../common/decorators/require-permissions.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { PortalScope } from '../../common/decorators/portal-scope.decorator';
import { PortalAuthService, type PortalSession } from './portal-auth.service';
import { PortalService, type PortalInviteResult } from './portal.service';

const customerParamsSchema = z.object({ id: z.string().uuid() });
const acceptSchema = z.object({
  token: z.string().min(20).max(200),
  password: z.string().min(10).max(200)
});
const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(200)
});

@ApiTags('portal')
@Controller()
export class PortalController {
  constructor(
    private readonly portal: PortalService,
    private readonly auth: PortalAuthService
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

  /** Public: the customer sets their password from the mailed link. */
  @Public()
  @Post('portal/accept')
  @HttpCode(200)
  accept(@Body(new ZodValidationPipe(acceptSchema)) body: { token: string; password: string }): Promise<{ email: string }> {
    return this.portal.accept(body);
  }

  /** Public: sign-in for a customer's portal account. */
  @Public()
  @Post('portal/login')
  @HttpCode(200)
  login(
    @Body(new ZodValidationPipe(loginSchema)) body: { email: string; password: string },
    @Req() request: Request
  ): Promise<PortalSession> {
    return this.auth.login(body, {
      ip: request.ip,
      userAgent: request.headers['user-agent'] ?? undefined
    });
  }

  @PortalScope()
  @RequireAuth()
  @Get('portal/me')
  me(@CurrentTenant() tenant: TenantContext) {
    return this.auth.me(tenant);
  }

  @PortalScope()
  @RequireAuth()
  @Post('portal/logout')
  @HttpCode(204)
  async logout(@CurrentTenant() tenant: TenantContext): Promise<void> {
    await this.auth.logout(tenant);
  }
}
