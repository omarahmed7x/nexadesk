import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { SettingsService, type OrganizationSecuritySettings, type OrganizationSettings } from './settings.service';

const securitySchema = z
  .object({
    /** Minutes of inactivity before a member of this organization is signed out. Null clears it. */
    sessionIdleMinutes: z.number().int().min(5).max(10080).nullable().optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Nothing to change' });

const patchSchema = z
  .object({ csatEnabled: z.boolean().optional() })
  .refine((value) => Object.keys(value).length > 0, { message: 'Nothing to change' });

@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @RequirePermissions('settings.view')
  @ApiOperation({ summary: 'The organization settings the product actually honours' })
  get(@CurrentTenant() tenant: TenantContext): Promise<OrganizationSettings> {
    return this.settings.get(tenant);
  }

  @Get('security')
  @RequirePermissions('settings.security')
  @ApiOperation({ summary: 'The security settings this organization controls, and the platform rules' })
  getSecurity(@CurrentTenant() tenant: TenantContext): Promise<OrganizationSecuritySettings> {
    return this.settings.getSecurity(tenant);
  }

  @Patch('security')
  @RequirePermissions('settings.security')
  @ApiOperation({ summary: 'Change the organization session idle timeout' })
  updateSecurity(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(securitySchema)) body: { sessionIdleMinutes?: number | null }
  ): Promise<OrganizationSecuritySettings> {
    return this.settings.updateSecurity(tenant, body);
  }

  @Patch()
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'Change an organization setting' })
  update(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(patchSchema)) body: Partial<OrganizationSettings>
  ): Promise<OrganizationSettings> {
    return this.settings.update(tenant, body);
  }
}
