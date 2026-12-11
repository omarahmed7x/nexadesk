import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentPlatform } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedRequest } from '../../common/decorators/current-user.decorator';
import { PlatformScope } from '../../common/decorators/platform-scope.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { PlatformContext } from '../../database/platform-context';
import {
  PlatformService,
  type OrganizationDetail,
  type OrganizationRow,
  type PlatformMetrics,
  type PlatformSessionResult
} from './platform.service';

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200)
});
const listSchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.enum(['active', 'suspended', 'trial', 'expired', 'deleted']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0)
});
const idSchema = z.object({ id: z.string().uuid() });
const suspendSchema = z.object({ reason: z.string().trim().min(3).max(300) });

@ApiTags('platform')
@PlatformScope()
@Controller('platform')
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Public()
  @Post('auth/login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sign in to platform administration (super admin only)' })
  login(
    @Body(new ZodValidationPipe(loginSchema)) dto: { email: string; password: string },
    @Req() request: AuthenticatedRequest
  ): Promise<PlatformSessionResult> {
    return this.platform.login(dto, { ip: request.ip, userAgent: request.headers['user-agent'] });
  }

  @Get('metrics')
  @RequirePermissions('platform.metrics.view')
  @ApiOperation({ summary: 'Platform-wide counts across every organization' })
  metrics(): Promise<PlatformMetrics> {
    return this.platform.metrics();
  }

  @Get('organizations')
  @RequirePermissions('platform.organizations.view')
  @ApiOperation({ summary: 'Every organization, newest first' })
  organizations(
    @Query(new ZodValidationPipe(listSchema)) query: { search?: string; status?: string; limit: number; offset: number }
  ): Promise<{ items: OrganizationRow[]; total: number }> {
    return this.platform.organizations(query);
  }

  @Get('organizations/:id')
  @RequirePermissions('platform.organizations.view')
  @ApiOperation({ summary: 'One organization with its live usage' })
  organization(
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<OrganizationDetail> {
    return this.platform.organization(params.id);
  }

  @Post('organizations/:id/suspend')
  @HttpCode(200)
  @RequirePermissions('platform.organizations.manage')
  @ApiOperation({ summary: 'Suspend an organization and end its live sessions' })
  suspend(
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(suspendSchema)) dto: { reason: string },
    @CurrentPlatform() platform: PlatformContext
  ): Promise<OrganizationRow> {
    return this.platform.suspend(params.id, dto.reason, platform.userId);
  }

  @Post('organizations/:id/reactivate')
  @HttpCode(200)
  @RequirePermissions('platform.organizations.manage')
  @ApiOperation({ summary: 'Reactivate a suspended organization' })
  reactivate(
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @CurrentPlatform() platform: PlatformContext
  ): Promise<OrganizationRow> {
    return this.platform.reactivate(params.id, platform.userId);
  }
}
