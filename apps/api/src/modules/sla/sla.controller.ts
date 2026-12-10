import { Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import type { TenantContext } from '../../database/tenant-context';
import { SlaService, type SlaBreachRow } from './sla.service';
import { SlaSweepService, type SweepResult } from './sla-sweep.service';

const breachesQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50)
});

@ApiTags('sla')
@Controller('sla')
export class SlaController {
  constructor(
    private readonly sweep: SlaSweepService,
    private readonly sla: SlaService
  ) {}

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

  /**
   * The breach log. Reports need one place to read what was missed, with the ticket it belongs
   * to, instead of walking every ticket.
   */
  @Get('breaches')
  @RequirePermissions('sla.view')
  breaches(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: Record<string, string | undefined>
  ): Promise<SlaBreachRow[]> {
    const parsed = breachesQuerySchema.parse(query);
    return this.sla.listBreaches(tenant, {
      from: parsed.from,
      to: parsed.to,
      limit: parsed.limit
    });
  }
}
