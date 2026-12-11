import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import type { TenantContext } from '../../database/tenant-context';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { SlaService, type BusinessHoursView, type HolidayRow, type SlaBreachRow, type SlaPolicyRow } from './sla.service';
import { SlaSweepService, type SweepResult } from './sla-sweep.service';
import { SlaSchedulerService } from './sla-scheduler.service';

const policyParamsSchema = z.object({ id: z.string().uuid() });
const holidayParamsSchema = z.object({ id: z.string().uuid(), holidayId: z.string().uuid() });
const policyUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    firstResponseMinutes: z.number().int().min(1).max(20160).optional(),
    resolutionMinutes: z.number().int().min(1).max(20160).optional(),
    pauseOnPending: z.boolean().optional(),
    isActive: z.boolean().optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Nothing to change' });
const windowSchema = z.object({
  startMinute: z.number().int().min(0).max(1440),
  endMinute: z.number().int().min(0).max(1440)
});
const businessHoursSchema = z.object({
  name: z.string().trim().min(1).max(100).default('Business hours'),
  timezone: z.string().trim().min(1).max(64),
  weeklySchedule: z.record(z.string().regex(/^[0-6]$/), z.array(windowSchema).max(4)),
  isDefault: z.boolean().default(true)
});
const holidaySchema = z.object({
  date: z.coerce.date(),
  name: z.string().trim().min(1).max(200),
  isRecurringAnnual: z.boolean().default(false)
});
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
    private readonly sla: SlaService,
    private readonly scheduler: SlaSchedulerService
  ) {}

  /**
   * What the scheduled sweep has actually done: the last pass with its real numbers, whether a
   * pass holds the lock right now, and where the next pass will resume from.
   */
  @Get('sweep/status')
  @RequirePermissions('sla.view')
  sweepStatus() {
    return this.scheduler.status();
  }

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

  /** Every SLA policy in the organization, which is the table the SLA screen shows. */
  @Get('policies')
  @RequirePermissions('sla.view')
  policies(@CurrentTenant() tenant: TenantContext): Promise<SlaPolicyRow[]> {
    return this.sla.listPolicies(tenant);
  }

  @Get('policies/:id')
  @RequirePermissions('sla.view')
  policy(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(policyParamsSchema)) params: { id: string }
  ): Promise<SlaPolicyRow> {
    return this.sla.getPolicy(tenant, params.id);
  }

  /** Editing the targets re-plans the open tickets on the policy. */
  @Patch('policies/:id')
  @RequirePermissions('sla.manage')
  updatePolicy(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(policyParamsSchema)) params: { id: string },
    @Body(new ZodValidationPipe(policyUpdateSchema)) body: {
      name?: string;
      firstResponseMinutes?: number;
      resolutionMinutes?: number;
      pauseOnPending?: boolean;
      isActive?: boolean;
    }
  ): Promise<SlaPolicyRow> {
    return this.sla.updatePolicy(tenant, params.id, body);
  }

  /** The working calendar a policy counts in, or the every-minute default it is using today. */
  @Get('policies/:id/business-hours')
  @RequirePermissions('sla.manage')
  businessHours(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(policyParamsSchema)) params: { id: string }
  ): Promise<BusinessHoursView> {
    return this.sla.getBusinessHours(tenant, params.id);
  }

  /**
   * Saves the calendar and re-plans the open tickets on the policy, which is what SLA-T10 asks
   * for: a change of working hours must not leave a deadline computed on the old ones.
   */
  @Put('policies/:id/business-hours')
  @RequirePermissions('sla.manage')
  setBusinessHours(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(policyParamsSchema)) params: { id: string },
    @Body(new ZodValidationPipe(businessHoursSchema)) body: BusinessHoursView
  ): Promise<BusinessHoursView> {
    return this.sla.setBusinessHours(tenant, params.id, body);
  }

  @Get('policies/:id/holidays')
  @RequirePermissions('sla.manage')
  holidays(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(policyParamsSchema)) params: { id: string }
  ): Promise<HolidayRow[]> {
    return this.sla.listHolidays(tenant, params.id);
  }

  /** A holiday never counts toward an SLA (SLA-T02), so adding one re-plans the open tickets. */
  @Post('policies/:id/holidays')
  @RequirePermissions('sla.manage')
  addHoliday(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(policyParamsSchema)) params: { id: string },
    @Body(new ZodValidationPipe(holidaySchema)) body: { date: Date; name: string; isRecurringAnnual: boolean }
  ): Promise<HolidayRow> {
    return this.sla.addHoliday(tenant, params.id, body);
  }

  @Delete('policies/:id/holidays/:holidayId')
  @RequirePermissions('sla.manage')
  removeHoliday(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(holidayParamsSchema)) params: { id: string; holidayId: string }
  ): Promise<{ removed: true }> {
    return this.sla.removeHoliday(tenant, params.id, params.holidayId);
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
