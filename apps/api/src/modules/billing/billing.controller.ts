import { Body, Controller, Get, Headers, HttpCode, Param, Post, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { BillingService, type InvoiceRow, type PlanRow, type SubscriptionRow } from './billing.service';
import { InvoicePdfService } from './invoice-pdf.service';

const subscribeSchema = z.object({
  planKey: z.string().trim().min(2).max(40),
  cycle: z.enum(['monthly', 'annual'])
});
const planSchema = z.object({ planKey: z.string().trim().min(2).max(40) });
const cancelSchema = z.object({ atPeriodEnd: z.boolean().default(true) });
const paySchema = z.object({ idempotencyKey: z.string().trim().min(8).max(80) });
const invoiceParamsSchema = z.object({ id: z.string().uuid() });

@ApiTags('billing')
@Controller('billing')
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly invoicePdf: InvoicePdfService
  ) {}

  @Get('plans')
  @RequirePermissions('billing.view')
  @ApiOperation({ summary: 'Active subscription plans' })
  plans(): Promise<PlanRow[]> {
    return this.billing.listPlans();
  }

  @Get('subscription')
  @RequirePermissions('billing.view')
  @ApiOperation({ summary: 'Current subscription with its limits and live usage' })
  subscription(@CurrentTenant() tenant: TenantContext): Promise<SubscriptionRow | null> {
    return this.billing.subscription(tenant);
  }

  @Post('subscribe')
  @RequirePermissions('billing.manage')
  @ApiOperation({ summary: 'Start a subscription (simulated billing, no charge)' })
  subscribe(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(subscribeSchema)) body: { planKey: string; cycle: 'monthly' | 'annual' }
  ): Promise<SubscriptionRow> {
    return this.billing.subscribe(tenant, tenant.userId, body);
  }

  @Post('upgrade')
  @RequirePermissions('billing.manage')
  @ApiOperation({ summary: 'Move to a higher plan' })
  upgrade(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(planSchema)) body: { planKey: string }
  ): Promise<SubscriptionRow> {
    return this.billing.upgrade(tenant, tenant.userId, body.planKey);
  }

  @Post('downgrade')
  @RequirePermissions('billing.manage')
  @ApiOperation({ summary: 'Move to a lower plan' })
  downgrade(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(planSchema)) body: { planKey: string }
  ): Promise<SubscriptionRow> {
    return this.billing.downgrade(tenant, tenant.userId, body.planKey);
  }

  @Post('cancel')
  @HttpCode(200)
  @RequirePermissions('billing.manage')
  @ApiOperation({ summary: 'Cancel now or at the end of the paid period' })
  cancel(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(cancelSchema)) body: { atPeriodEnd: boolean }
  ): Promise<SubscriptionRow> {
    return this.billing.cancel(tenant, tenant.userId, body.atPeriodEnd);
  }

  @Get('invoices')
  @RequirePermissions('billing.view')
  @ApiOperation({ summary: 'Invoices of the current organization' })
  invoices(@CurrentTenant() tenant: TenantContext): Promise<InvoiceRow[]> {
    return this.billing.invoices(tenant);
  }

  /**
   * The invoice as a PDF, generated on the server with an embedded Arabic font
   * (docs/01 C-09). The first call stores the file and every later call serves those same
   * bytes, so a downloaded invoice never changes under the customer.
   */
  @Get('invoices/:id/pdf')
  @RequirePermissions('billing.view')
  @ApiOperation({ summary: 'Download one invoice as a PDF' })
  async invoicePdfFile(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(invoiceParamsSchema)) params: { id: string },
    @Headers('accept-language') acceptLanguage: string | undefined,
    @Res({ passthrough: true }) response: Response
  ): Promise<StreamableFile> {
    const locale = (acceptLanguage ?? '').trim().toLowerCase().startsWith('en') ? 'en' : 'ar';
    const file = await this.invoicePdf.get(tenant, params.id, locale);
    response.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${file.filename}"`,
      'Content-Length': String(file.body.byteLength)
    });
    return new StreamableFile(file.body);
  }

  @Post('invoices/:id/simulate-payment')
  @HttpCode(200)
  @RequirePermissions('billing.manage')
  @ApiOperation({ summary: 'Record a simulated payment on an open invoice (no money moves)' })
  simulatePayment(
    @CurrentTenant() tenant: TenantContext,
    @Param('id') invoiceId: string,
    @Body(new ZodValidationPipe(paySchema)) body: { idempotencyKey: string }
  ): Promise<{ invoice: InvoiceRow; simulated: true; message: string }> {
    return this.billing.simulatePayment(tenant, tenant.userId, invoiceId, body.idempotencyKey);
  }
}
