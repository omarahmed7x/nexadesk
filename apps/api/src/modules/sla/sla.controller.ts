import { Controller, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import type { TenantContext } from '../../database/tenant-context';
import { SlaSweepService, type SweepResult } from './sla-sweep.service';

@ApiTags('sla')
@Controller('sla')
export class SlaController {
  constructor(private readonly sweep: SlaSweepService) {}

  /**
   * The same sweep the scheduled job runs, on demand. It exists so a test and an operator can
   * see the result immediately instead of waiting for the next tick.
   */
  @Post('sweep')
  @HttpCode(200)
  @RequirePermissions('tickets.update')
  run(@CurrentTenant() tenant: TenantContext): Promise<SweepResult> {
    return this.sweep.sweepOrganization(tenant, new Date());
  }
}
