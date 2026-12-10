import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import type { TenantContext } from '../../database/tenant-context';
import { DashboardService, type DashboardSummary } from './dashboard.service';

@ApiTags('dashboard')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  /** The operational numbers the home screen shows, counted on request. */
  @Get('summary')
  @RequirePermissions('tickets.view')
  summary(@CurrentTenant() tenant: TenantContext): Promise<DashboardSummary> {
    return this.dashboard.summary(tenant);
  }
}
