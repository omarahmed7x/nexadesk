import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermissions, RequirePermissions } from '../../common/decorators/require-permissions.decorator';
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
  @RequireAnyPermissions('reports.view', 'reports.view.own')
  @ApiOperation({ summary: 'Ticket volume and outcomes for a window' })
  tickets(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(rangeSchema)) query: { from?: Date; to?: Date }
  ): Promise<TicketsReport> {
    return this.reports.tickets(tenant, range(query));
  }

  /**
   * The export of the same window the screen is showing (docs/07-api.md). The permission is
   * `reports.export`, not `reports.view`: reading a number on a screen and taking a file of it
   * out of the product are two different rights in the catalogue.
   */
  @Get('tickets/export.csv')
  @RequirePermissions('reports.export')
  @ApiOperation({ summary: 'The ticket report as a CSV download' })
  async ticketsCsv(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(rangeSchema)) query: { from?: Date; to?: Date },
    @Res({ passthrough: true }) res: Response
  ): Promise<string> {
    const file = await this.reports.ticketsCsv(tenant, range(query));
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
    return file.body;
  }

  @Get('sla/export.csv')
  @RequirePermissions('reports.export')
  @ApiOperation({ summary: 'The SLA report as a CSV download' })
  async slaCsv(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(rangeSchema)) query: { from?: Date; to?: Date },
    @Res({ passthrough: true }) res: Response
  ): Promise<string> {
    const file = await this.reports.slaCsv(tenant, range(query));
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
    return file.body;
  }

  @Get('sla')
  @RequireAnyPermissions('reports.view', 'reports.view.own')
  @ApiOperation({ summary: 'SLA compliance and breaches for a window' })
  sla(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(rangeSchema)) query: { from?: Date; to?: Date }
  ): Promise<SlaReport> {
    return this.reports.sla(tenant, range(query));
  }
}
