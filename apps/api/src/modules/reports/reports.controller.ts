import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { ReportsService, type SlaReport, type TicketsReport } from './reports.service';

const rangeSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional()
});

/** A report with no dates asks for the last 30 days, which is the window the screens open on. */
function range(input: { from?: Date; to?: Date }): { from: Date; to: Date } {
  const to = input.to ?? new Date();
  const from = input.from ?? new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
  return { from, to };
}

@ApiTags('reports')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('tickets')
  @RequirePermissions('reports.view')
  @ApiOperation({ summary: 'Ticket volume and outcomes for a window' })
  tickets(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(rangeSchema)) query: { from?: Date; to?: Date }
  ): Promise<TicketsReport> {
    return this.reports.tickets(tenant, range(query));
  }

  @Get('sla')
  @RequirePermissions('reports.view')
  @ApiOperation({ summary: 'SLA compliance and breaches for a window' })
  sla(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(rangeSchema)) query: { from?: Date; to?: Date }
  ): Promise<SlaReport> {
    return this.reports.sla(tenant, range(query));
  }
}
