import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';
import { BillingService } from './billing.service';

export type LimitKind = 'users' | 'customers' | 'tickets' | 'storage';

interface PlanLimits {
  key: string;
  maxUsers: number;
  maxCustomers: number;
  maxTicketsPerMonth: number;
  storageLimitMb: number;
}

/**
 * Server-side gates for the plan limits (docs/06-business-rules.md §3).
 *
 * The screen shows usage against the limits, so the limits have to be real: this is the one place
 * that decides whether a write fits the plan, and every create path calls it. Two rules that are
 * deliberate:
 *
 * - An organization with no active subscription is not gated. Gating it would lock out every
 *   organization that never subscribed (including a trial that has not paid yet) and would make
 *   the product unusable before the first invoice. The refusal message says a plan is needed.
 * - A subscription with no matching plan row is treated as ungated rather than as zero limits,
 *   because a data problem must not look like a customer hitting their ceiling.
 */
@Injectable()
export class EntitlementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService
  ) {}

  private async planFor(tenant: TenantContext): Promise<PlanLimits | null> {
    const subscription = await this.prisma.scoped.subscription.findFirst({
      where: { organizationId: tenant.organizationId, status: { in: ['trial', 'active', 'past_due'] } },
      include: { plan: true },
      orderBy: { createdAt: 'desc' }
    });
    if (!subscription) return null;
    const plan = subscription.plan;
    return {
      key: plan.key,
      maxUsers: plan.maxUsers,
      maxCustomers: plan.maxCustomers,
      maxTicketsPerMonth: plan.maxTicketsPerMonth,
      storageLimitMb: plan.storageLimitMb
    };
  }

  private limitOf(plan: PlanLimits, kind: LimitKind): number {
    switch (kind) {
      case 'users':
        return plan.maxUsers;
      case 'customers':
        return plan.maxCustomers;
      case 'tickets':
        return plan.maxTicketsPerMonth;
      case 'storage':
        return plan.storageLimitMb;
    }
  }

  private async usedOf(tenant: TenantContext, kind: LimitKind): Promise<number> {
    const usage = await this.billing.usageRaw(tenant);
    switch (kind) {
      case 'users': {
        // A seat is taken by a member or by an invitation that has not been accepted yet;
        // otherwise a plan of three could hand out ten invitations that all land later.
        const pending = await this.prisma.scoped.invitation.count({
          where: { organizationId: tenant.organizationId, status: 'pending', expiresAt: { gt: new Date() } }
        });
        return usage.users + pending;
      }
      case 'customers':
        return usage.customers;
      case 'tickets':
        return usage.ticketsThisMonth;
      case 'storage':
        return Math.floor(usage.storageBytes / (1024 * 1024));
    }
  }

  /**
   * Refuses the write when it would take the organization past the plan's limit.
   *
   * `additional` is what the write itself would add: one more user, customer or ticket, or the
   * size of the upload in bytes. Storage is compared in whole megabytes, rounded up, so a plan of
   * 1024 MB refuses the upload that would start the 1025th.
   */
  async assertWithin(tenant: TenantContext, kind: LimitKind, additional = 1): Promise<void> {
    const plan = await this.planFor(tenant);
    if (!plan) return;

    const limit = this.limitOf(plan, kind);
    const used = await this.usedOf(tenant, kind);
    const adding = kind === 'storage' ? Math.ceil(additional / (1024 * 1024)) : additional;
    if (used + adding <= limit) return;

    throw new ForbiddenException({
      code: 'PLAN_LIMIT_REACHED',
      message:
        kind === 'storage'
          ? `This upload does not fit the ${plan.key} plan storage limit. Upgrade the plan to add more space.`
          : `The ${plan.key} plan allows ${limit} ${kind}, and the organization is at ${used}. Upgrade the plan to add more.`,
      details: { kind, used, limit, plan: plan.key }
    });
  }

  /** What the caller may still add, for screens that want to warn before the write. */
  async remaining(tenant: TenantContext, kind: LimitKind): Promise<{ used: number; limit: number; plan: string } | null> {
    const plan = await this.planFor(tenant);
    if (!plan) return null;
    return { used: await this.usedOf(tenant, kind), limit: this.limitOf(plan, kind), plan: plan.key };
  }
}
