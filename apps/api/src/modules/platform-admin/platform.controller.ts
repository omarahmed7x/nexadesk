import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentPlatform } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedRequest } from '../../common/decorators/current-user.decorator';
import { PlatformScope } from '../../common/decorators/platform-scope.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { PlatformContext } from '../../database/platform-context';
import { PlatformAuditService, type PlatformAuditRow } from './platform-audit.service';
import {
  PlatformService,
  type OrganizationDetail,
  type OrganizationRow,
  type PlanPatch,
  type PlatformSettingsPatch,
  type PlanRow,
  type PlatformMetrics,
  type PlatformSettingsRow,
  type PlatformSessionResult
} from './platform.service';

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200)
});
const listSchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.enum(['active', 'suspended', 'trial', 'expired', 'deleted']).optional(),
  includeTest: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((value) => value === true || value === 'true')
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0)
});
const idSchema = z.object({ id: z.string().uuid() });
const suspendSchema = z.object({ reason: z.string().trim().min(3).max(300) });
const settingsPatchSchema = z
  .object({
    defaultLocale: z.enum(['ar', 'en']).optional(),
    defaultTheme: z.enum(['light', 'dark', 'system']).optional(),
    maintenanceMode: z.boolean().optional(),
    maintenanceNote: z.string().trim().max(300).nullable().optional(),
    securityPolicy: z
      .object({
        passwordMinLength: z.number().int().min(8).max(128).optional(),
        maxFailedLogins: z.number().int().min(3).max(20).optional(),
        lockMinutes: z.number().int().min(1).max(1440).optional(),
        sessionIdleMinutes: z.number().int().min(0).max(10080).optional()
      })
      .optional(),
    mailSettings: z
      .object({
        fromName: z.string().trim().min(2).max(80).optional(),
        fromEmail: z.string().trim().email().max(254).optional(),
        replyTo: z.string().trim().email().max(254).nullable().optional()
      })
      .optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Nothing to change' });
const auditQuerySchema = z.object({
  action: z.string().trim().max(80).optional(),
  entityType: z.string().trim().max(60).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0)
});
const planCreateSchema = z.object({
  key: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9-]+$/, 'Use lower case letters, digits and dashes'),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(400).optional(),
  monthlyPrice: z.number().min(0).max(1_000_000).optional(),
  annualPrice: z.number().min(0).max(10_000_000).optional(),
  maxUsers: z.number().int().min(1).max(1_000_000).optional(),
  maxCustomers: z.number().int().min(0).max(10_000_000).optional(),
  maxTicketsPerMonth: z.number().int().min(0).max(10_000_000).optional(),
  storageLimitMb: z.number().int().min(0).max(10_000_000).optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  features: z
    .array(
      z.object({
        key: z.string().trim().min(2).max(60),
        enabled: z.boolean(),
        limit: z.number().int().min(0).max(10_000_000).nullable()
      })
    )
    .max(50)
    .optional()
});
const planPatchSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().max(400).optional(),
    monthlyPrice: z.number().min(0).max(1_000_000).optional(),
    annualPrice: z.number().min(0).max(10_000_000).optional(),
    maxUsers: z.number().int().min(1).max(1_000_000).optional(),
    maxCustomers: z.number().int().min(0).max(10_000_000).optional(),
    maxTicketsPerMonth: z.number().int().min(0).max(10_000_000).optional(),
    storageLimitMb: z.number().int().min(0).max(10_000_000).optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
    features: z
      .array(
        z.object({
          key: z.string().trim().min(2).max(60),
          enabled: z.boolean(),
          limit: z.number().int().min(0).max(10_000_000).nullable()
        })
      )
      .max(50)
      .optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Nothing to change' });

@ApiTags('platform')
@PlatformScope()
@Controller('platform')
export class PlatformController {
  constructor(
    private readonly platform: PlatformService,
    private readonly platformAudit: PlatformAuditService
  ) {}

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

  @Get('plans')
  @RequirePermissions('platform.plans.manage')
  @ApiOperation({ summary: 'Every plan, including inactive ones, with its live subscription count' })
  plans(@Query('includeInactive') includeInactive?: string): Promise<PlanRow[]> {
    return this.platform.plans(includeInactive === 'true');
  }

  @Post('plans')
  @HttpCode(201)
  @RequirePermissions('platform.plans.manage')
  @ApiOperation({ summary: 'Add a plan' })
  createPlan(
    @Body(new ZodValidationPipe(planCreateSchema)) dto: PlanPatch & { key: string; name: string },
    @CurrentPlatform() platform: PlatformContext
  ): Promise<PlanRow> {
    return this.platform.createPlan(dto, platform.userId);
  }

  @Patch('plans/:id')
  @RequirePermissions('platform.plans.manage')
  @ApiOperation({ summary: 'Change a plan limit, price or feature' })
  updatePlan(
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(planPatchSchema)) dto: PlanPatch,
    @CurrentPlatform() platform: PlatformContext
  ): Promise<PlanRow> {
    return this.platform.updatePlan(params.id, dto, platform.userId);
  }

  @Get('settings')
  @RequirePermissions('platform.settings.manage')
  @ApiOperation({ summary: 'Platform settings: defaults for new organizations and maintenance mode' })
  settings(): Promise<PlatformSettingsRow> {
    return this.platform.settings();
  }

  @Patch('settings')
  @RequirePermissions('platform.settings.manage')
  @ApiOperation({ summary: 'Change a platform setting' })
  updateSettings(
    @Body(new ZodValidationPipe(settingsPatchSchema)) dto: PlatformSettingsPatch,
    @CurrentPlatform() platform: PlatformContext
  ): Promise<PlatformSettingsRow> {
    return this.platform.updateSettings(dto, platform.userId);
  }

  @Get('audit-logs')
  @RequirePermissions('platform.audit.view')
  @ApiOperation({ summary: 'What platform administration did, newest first' })
  auditLogs(
    @Query(new ZodValidationPipe(auditQuerySchema))
    query: { action?: string; entityType?: string; limit: number; offset: number }
  ): Promise<{ items: PlatformAuditRow[]; total: number }> {
    return this.platformAudit.list(query);
  }

  @Get('audit-logs/actions')
  @RequirePermissions('platform.audit.view')
  @ApiOperation({ summary: 'The platform actions actually recorded here' })
  auditActions(): Promise<string[]> {
    return this.platformAudit.actions();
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
