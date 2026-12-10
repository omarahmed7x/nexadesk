import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { PortalService, type PortalInviteResult } from './portal.service';

const customerParamsSchema = z.object({ id: z.string().uuid() });
const acceptSchema = z.object({
  token: z.string().min(20).max(200),
  password: z.string().min(10).max(200)
});

@ApiTags('portal')
@Controller()
export class PortalController {
  constructor(private readonly portal: PortalService) {}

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
}
