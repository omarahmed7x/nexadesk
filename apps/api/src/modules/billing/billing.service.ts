import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { TenantContext } from '../../database/tenant-context';
import { usageState, type UsageState } from './usage-state';

export interface PlanRow {
  key: string;
  name: string;
  description: string;
  monthlyPrice: string;
  annualPrice: string;
  currency: string;
  maxUsers: number;
  maxCustomers: number;
  maxTicketsPerMonth: number;
  storageLimitMb: number;
  features: Array<{ key: string; enabled: boolean; limit: number | null }>;
}

export interface UsageRow {
  users: number;
  customers: number;
  ticketsThisMonth: number;
  storageMb: number;
}

export interface SubscriptionRow {
  id: string;
  status: string;
  billingCycle: string;
  plan: { key: string; name: string; monthlyPrice: string; annualPrice: string; currency: string };
  startedAt: Date;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  canceledAt: Date | null;
  seats: number;
  limits: { maxUsers: number; maxCustomers: number; maxTicketsPerMonth: number; storageLimitMb: number };
  usage: UsageRow;
  /** The same counters as a percentage of the limit, with the 80/95 warning level the screen shows. */
  usageState: {
    users: UsageState;
    customers: UsageState;
    ticketsThisMonth: UsageState;
    storageMb: UsageState;
  };
}

export interface InvoiceRow {
  id: string;
  number: string;
  status: string;
  currency: string;
  subtotal: string;
  tax: string;
  total: string;
  issuedAt: Date;
  dueAt: Date;
  paidAt: Date | null;
  periodStart: Date;
  periodEnd: Date;
  lines: Array<{ description: string; quantity: number; unitPrice: string; amount: string }>;
}

const TAX_RATE = new Prisma.Decimal('0.14');

const money = (value: Prisma.Decimal): string => value.toFixed(2);

/** Adding one month or one year to a date without drifting on month ends. */
function addCycle(from: Date, cycle: 'monthly' | 'annual'): Date {
  const next = new Date(from.getTime());
  if (cycle === 'monthly') next.setUTCMonth(next.getUTCMonth() + 1);
  else next.setUTCFullYear(next.getUTCFullYear() + 1);
  return next;
}

/**
 * Billing inside the company (docs/09-ui-spec.md §14). There is no payment provider in this
 * version (docs/11-decisions-needed.md R-08): a payment is a recorded simulation, and every
 * response that touches money says so.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService
  ) {}

  async listPlans(): Promise<PlanRow[]> {
    const plans = await this.prisma.unscoped.subscriptionPlan.findMany({
      where: { isActive: true },
      include: { features: { orderBy: { featureKey: 'asc' } } },
      orderBy: [{ sortOrder: 'asc' }, { monthlyPrice: 'asc' }]
    });
    return plans.map((plan) => ({
      key: plan.key,
      name: plan.name,
      description: plan.description,
      monthlyPrice: money(plan.monthlyPrice),
      annualPrice: money(plan.annualPrice),
      currency: plan.currency,
      maxUsers: plan.maxUsers,
      maxCustomers: plan.maxCustomers,
      maxTicketsPerMonth: plan.maxTicketsPerMonth,
      storageLimitMb: plan.storageLimitMb,
      features: plan.features.map((feature) => ({ key: feature.featureKey, enabled: feature.isEnabled, limit: feature.limitValue }))
    }));
  }

  /**
   * The raw counters behind every limit check. The billing screen and the enforcement both read
   * them from here, so a number on the screen and the gate that refuses a write can never
   * disagree about what "used" means.
   */
  async usageRaw(tenant: TenantContext): Promise<{ users: number; customers: number; ticketsThisMonth: number; storageBytes: number }> {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);

    const [users, customers, ticketsThisMonth, storage] = await Promise.all([
      this.prisma.scoped.membership.count({ where: { organizationId: tenant.organizationId, status: 'active' } }),
      this.prisma.scoped.customer.count({ where: { organizationId: tenant.organizationId, deletedAt: null } }),
      this.prisma.scoped.ticket.count({
        where: { organizationId: tenant.organizationId, deletedAt: null, createdAt: { gte: monthStart } }
      }),
      this.prisma.scoped.storedFile.aggregate({ where: { organizationId: tenant.organizationId }, _sum: { sizeBytes: true } })
    ]);

    return { users, customers, ticketsThisMonth, storageBytes: Number(storage._sum.sizeBytes ?? 0) };
  }

  /** The same counters, shaped for the screen (megabytes, rounded once). */
  async usage(tenant: TenantContext): Promise<UsageRow> {
    const raw = await this.usageRaw(tenant);
    return {
      users: raw.users,
      customers: raw.customers,
      ticketsThisMonth: raw.ticketsThisMonth,
      storageMb: Math.round((raw.storageBytes / (1024 * 1024)) * 10) / 10
    };
  }

  async subscription(tenant: TenantContext): Promise<SubscriptionRow | null> {
    const row = await this.prisma.scoped.subscription.findFirst({
      where: { organizationId: tenant.organizationId, status: { in: ['trial', 'active', 'past_due'] } },
      include: { plan: true },
      orderBy: { createdAt: 'desc' }
    });
    if (!row) return null;
    const usage = await this.usage(tenant);
    return {
      id: row.id,
      status: row.status,
      billingCycle: row.billingCycle,
      plan: {
        key: row.plan.key,
        name: row.plan.name,
        monthlyPrice: money(row.plan.monthlyPrice),
        annualPrice: money(row.plan.annualPrice),
        currency: row.plan.currency
      },
      startedAt: row.startedAt,
      currentPeriodStart: row.currentPeriodStart,
      currentPeriodEnd: row.currentPeriodEnd,
      cancelAtPeriodEnd: row.cancelAtPeriodEnd,
      canceledAt: row.canceledAt,
      seats: row.seats,
      limits: {
        maxUsers: row.plan.maxUsers,
        maxCustomers: row.plan.maxCustomers,
        maxTicketsPerMonth: row.plan.maxTicketsPerMonth,
        storageLimitMb: row.plan.storageLimitMb
      },
      usage,
      usageState: {
        users: usageState(usage.users, row.plan.maxUsers),
        customers: usageState(usage.customers, row.plan.maxCustomers),
        ticketsThisMonth: usageState(usage.ticketsThisMonth, row.plan.maxTicketsPerMonth),
        storageMb: usageState(usage.storageMb, row.plan.storageLimitMb)
      }
    };
  }

  private async planByKey(key: string) {
    const plan = await this.prisma.unscoped.subscriptionPlan.findFirst({ where: { key, isActive: true } });
    if (!plan) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'Plan not found' });
    return plan;
  }

  private async openInvoice(tenant: TenantContext, subscriptionId: string, planKey: string, price: Prisma.Decimal, cycle: 'monthly' | 'annual', periodStart: Date, periodEnd: Date, currency: string): Promise<string> {
    const tax = price.mul(TAX_RATE).toDecimalPlaces(2);
    const total = price.add(tax);
    // Invoice numbers are unique across the platform; the sequence hands each one out once,
    // where counting rows would race with a concurrent subscribe.
    const [sequence] = await this.prisma.unscoped.$queryRaw<Array<{ value: bigint }>>`SELECT nextval('invoice_number_seq') AS value`;
    const number = `INV-${new Date().getUTCFullYear()}-${String(Number(sequence?.value ?? 0)).padStart(5, '0')}`;
    const invoice = await this.prisma.scoped.invoice.create({
      data: {
        organizationId: tenant.organizationId,
        subscriptionId,
        number,
        status: 'open',
        currency,
        subtotal: price,
        tax,
        total,
        issuedAt: new Date(),
        dueAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        periodStart,
        periodEnd
      }
    });
    await this.prisma.scoped.invoiceLineItem.create({
      data: {
        organizationId: tenant.organizationId,
        invoiceId: invoice.id,
        description: `${planKey} (${cycle})`,
        quantity: 1,
        unitPrice: price,
        amount: price,
        periodStart,
        periodEnd
      }
    });
    return invoice.id;
  }

  async subscribe(tenant: TenantContext, userId: string, input: { planKey: string; cycle: 'monthly' | 'annual' }): Promise<SubscriptionRow> {
    const existing = await this.prisma.scoped.subscription.findFirst({
      where: { organizationId: tenant.organizationId, status: { in: ['trial', 'active', 'past_due'] } }
    });
    if (existing) throw new ConflictException({ code: 'ALREADY_SUBSCRIBED', message: 'This organization already has a subscription' });

    const plan = await this.planByKey(input.planKey);
    const now = new Date();
    const periodEnd = addCycle(now, input.cycle);
    const seats = await this.prisma.scoped.membership.count({ where: { organizationId: tenant.organizationId, status: 'active' } });
    const price = input.cycle === 'monthly' ? plan.monthlyPrice : plan.annualPrice;

    const subscription = await this.prisma.scoped.subscription.create({
      data: {
        organizationId: tenant.organizationId,
        planId: plan.id,
        status: 'active',
        billingCycle: input.cycle,
        startedAt: now,
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        seats,
        createdBy: userId
      }
    });
    await this.prisma.scoped.subscriptionEvent.create({
      data: {
        organizationId: tenant.organizationId,
        subscriptionId: subscription.id,
        eventType: 'subscribed',
        toStatus: 'active',
        toPlanId: plan.id,
        actorUserId: userId,
        metadata: { cycle: input.cycle, simulated: true }
      }
    });
    await this.openInvoice(tenant, subscription.id, plan.key, price, input.cycle, now, periodEnd, plan.currency);
    await this.audit.record(tenant, {
      action: 'subscription.started',
      entityType: 'subscription',
      entityId: subscription.id,
      after: { plan: plan.key, cycle: input.cycle }
    });
    const row = await this.subscription(tenant);
    if (!row) throw new Error('subscription disappeared right after creation');
    return row;
  }

  private async changePlan(tenant: TenantContext, userId: string, planKey: string, direction: 'upgrade' | 'downgrade'): Promise<SubscriptionRow> {
    const current = await this.prisma.scoped.subscription.findFirst({
      where: { organizationId: tenant.organizationId, status: { in: ['trial', 'active', 'past_due'] } },
      include: { plan: true }
    });
    if (!current) throw new NotFoundException({ code: 'NO_SUBSCRIPTION', message: 'This organization has no subscription' });
    const plan = await this.planByKey(planKey);
    if (plan.id === current.planId) throw new BadRequestException({ code: 'SAME_PLAN', message: 'That is already the current plan' });
    const movingUp = plan.sortOrder > current.plan.sortOrder;
    if (direction === 'upgrade' && !movingUp) throw new BadRequestException({ code: 'NOT_AN_UPGRADE', message: 'That plan is lower than the current one' });
    if (direction === 'downgrade' && movingUp) throw new BadRequestException({ code: 'NOT_A_DOWNGRADE', message: 'That plan is higher than the current one' });

    await this.prisma.scoped.subscription.update({ where: { id: current.id }, data: { planId: plan.id } });
    await this.prisma.scoped.subscriptionEvent.create({
      data: {
        organizationId: tenant.organizationId,
        subscriptionId: current.id,
        eventType: direction,
        fromPlanId: current.planId,
        toPlanId: plan.id,
        actorUserId: userId,
        metadata: { from: current.plan.key, to: plan.key, simulated: true }
      }
    });
    await this.audit.record(tenant, {
      action: direction === 'upgrade' ? 'subscription.upgraded' : 'subscription.downgraded',
      entityType: 'subscription',
      entityId: current.id,
      before: { plan: current.plan.key },
      after: { plan: plan.key }
    });
    const row = await this.subscription(tenant);
    if (!row) throw new Error('subscription disappeared right after the change');
    return row;
  }

  upgrade(tenant: TenantContext, userId: string, planKey: string): Promise<SubscriptionRow> {
    return this.changePlan(tenant, userId, planKey, 'upgrade');
  }

  downgrade(tenant: TenantContext, userId: string, planKey: string): Promise<SubscriptionRow> {
    return this.changePlan(tenant, userId, planKey, 'downgrade');
  }

  async cancel(tenant: TenantContext, userId: string, atPeriodEnd: boolean): Promise<SubscriptionRow> {
    const current = await this.prisma.scoped.subscription.findFirst({
      where: { organizationId: tenant.organizationId, status: { in: ['trial', 'active', 'past_due'] } }
    });
    if (!current) throw new NotFoundException({ code: 'NO_SUBSCRIPTION', message: 'This organization has no subscription' });
    if (current.cancelAtPeriodEnd) throw new ConflictException({ code: 'ALREADY_CANCELED', message: 'The subscription is already set to end' });

    await this.prisma.scoped.subscription.update({
      where: { id: current.id },
      data: atPeriodEnd
        ? { cancelAtPeriodEnd: true, canceledAt: new Date() }
        : { status: 'canceled', canceledAt: new Date(), cancelAtPeriodEnd: false }
    });
    await this.prisma.scoped.subscriptionEvent.create({
      data: {
        organizationId: tenant.organizationId,
        subscriptionId: current.id,
        eventType: atPeriodEnd ? 'cancel_at_period_end' : 'cancel_now',
        fromStatus: current.status,
        toStatus: atPeriodEnd ? current.status : 'canceled',
        actorUserId: userId,
        metadata: { simulated: true }
      }
    });
    await this.audit.record(tenant, {
      action: atPeriodEnd ? 'subscription.cancel_scheduled' : 'subscription.canceled',
      entityType: 'subscription',
      entityId: current.id,
      before: { status: current.status, cancelAtPeriodEnd: false },
      after: { status: atPeriodEnd ? current.status : 'canceled', cancelAtPeriodEnd: atPeriodEnd }
    });
    const row = await this.subscription(tenant);
    if (!row) throw new NotFoundException({ code: 'NO_SUBSCRIPTION', message: 'This organization has no subscription' });
    return row;
  }

  async invoices(tenant: TenantContext): Promise<InvoiceRow[]> {
    const rows = await this.prisma.scoped.invoice.findMany({
      where: { organizationId: tenant.organizationId },
      include: { lines: true },
      orderBy: { issuedAt: 'desc' },
      take: 100
    });
    return rows.map((row) => ({
      id: row.id,
      number: row.number,
      status: row.status,
      currency: row.currency,
      subtotal: money(row.subtotal),
      tax: money(row.tax),
      total: money(row.total),
      issuedAt: row.issuedAt,
      dueAt: row.dueAt,
      paidAt: row.paidAt,
      periodStart: row.periodStart,
      periodEnd: row.periodEnd,
      lines: row.lines.map((line) => ({
        description: line.description,
        quantity: line.quantity,
        unitPrice: money(line.unitPrice),
        amount: money(line.amount)
      }))
    }));
  }

  /**
   * The only payment path in this version: it records a simulation, never a charge. The
   * idempotency key makes a double click on "pay" one payment, and the response says
   * plainly that no money moved.
   */
  async simulatePayment(tenant: TenantContext, userId: string, invoiceId: string, idempotencyKey: string): Promise<{ invoice: InvoiceRow; simulated: true; message: string }> {
    const invoice = await this.prisma.scoped.invoice.findFirst({ where: { id: invoiceId, organizationId: tenant.organizationId }, include: { lines: true } });
    if (!invoice) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice not found' });
    // The idempotency key is checked first: a retried request must get the same answer, not a
    // "already paid" conflict caused by its own first attempt.
    const seen = await this.prisma.scoped.paymentTransaction.findFirst({ where: { idempotencyKey, organizationId: tenant.organizationId } });
    if (seen) {
      const rows = await this.invoices(tenant);
      const paid = rows.find((row) => row.id === invoiceId);
      if (paid) return { invoice: paid, simulated: true, message: 'Already recorded; nothing was charged twice.' };
    }

    if (invoice.status === 'paid') throw new ConflictException({ code: 'INVOICE_ALREADY_PAID', message: 'That invoice is already paid' });
    if (invoice.status !== 'open') throw new BadRequestException({ code: 'INVOICE_NOT_OPEN', message: 'Only an open invoice can be paid' });

    const now = new Date();
    await this.prisma.scoped.paymentTransaction.create({
      data: {
        organizationId: tenant.organizationId,
        invoiceId,
        provider: 'simulation',
        providerRef: `sim-${invoiceId.slice(0, 8)}-${Date.now()}`,
        status: 'succeeded',
        amount: invoice.total,
        currency: invoice.currency,
        idempotencyKey,
        processedAt: now,
        rawPayload: { simulated: true, by: userId }
      }
    });
    await this.prisma.scoped.invoice.update({ where: { id: invoiceId }, data: { status: 'paid', paidAt: now } });
    await this.prisma.scoped.subscriptionEvent.create({
      data: {
        organizationId: tenant.organizationId,
        subscriptionId: invoice.subscriptionId,
        eventType: 'payment_simulated',
        actorUserId: userId,
        metadata: { invoiceId, amount: money(invoice.total), simulated: true }
      }
    });

    const rows = await this.invoices(tenant);
    const paid = rows.find((row) => row.id === invoiceId);
    if (!paid) throw new Error('invoice disappeared right after payment');
    return { invoice: paid, simulated: true, message: 'Simulated payment recorded. No money was charged.' };
  }
}
