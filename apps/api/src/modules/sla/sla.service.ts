import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';
import { addWorkingMinutes, alwaysOnCalendar } from './business-calendar';

export interface TicketSla {
  policyId: string;
  policyName: string;
  firstResponseDueAt: Date;
  resolutionDueAt: Date;
  firstResponseAt: Date | null;
  resolvedAt: Date | null;
  state: string;
}

/** Business hours are not configured yet, so the calendar counts every minute for now. */
const DEFAULT_TIMEZONE = 'Africa/Cairo';

@Injectable()
export class SlaService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The policy that applies to a priority: an active policy for that priority first, then the
   * organization's default. A missing policy is not an error; the ticket simply has no target.
   */
  private async policyFor(tenant: TenantContext, priority: string) {
    const byPriority = await this.prisma.scoped.slaPolicy.findFirst({
      where: { organizationId: tenant.organizationId, priority: priority as never, isActive: true }
    });
    if (byPriority) return byPriority;
    return this.prisma.scoped.slaPolicy.findFirst({
      where: { organizationId: tenant.organizationId, isDefault: true, isActive: true }
    });
  }

  /** Computes and stores the two deadlines for a new ticket. Safe to call twice. */
  async ensureForTicket(
    tenant: TenantContext,
    ticket: { id: string; priority: string; createdAt: Date }
  ): Promise<void> {
    const existing = await this.prisma.scoped.slaTracking.findFirst({ where: { ticketId: ticket.id } });
    if (existing) return;
    const policy = await this.policyFor(tenant, ticket.priority);
    if (!policy) return;

    const calendar = alwaysOnCalendar(DEFAULT_TIMEZONE);
    const firstResponse = addWorkingMinutes(calendar, ticket.createdAt, policy.firstResponseMinutes);
    const resolution = addWorkingMinutes(calendar, ticket.createdAt, policy.resolutionMinutes);

    await this.prisma.scoped.slaTracking.create({
      data: {
        organizationId: tenant.organizationId,
        ticketId: ticket.id,
        slaPolicyId: policy.id,
        firstResponseDueAt: firstResponse.dueAt,
        resolutionDueAt: resolution.dueAt,
        state: 'ok',
        nextCheckAt: firstResponse.dueAt
      }
    });
  }

  /** The SLA a screen shows for one ticket, or null when the ticket has no policy. */
  async forTicket(tenant: TenantContext, ticketId: string): Promise<TicketSla | null> {
    const row = await this.prisma.scoped.slaTracking.findFirst({
      where: { ticketId, organizationId: tenant.organizationId },
      include: { policy: { select: { name: true } } }
    });
    if (!row) return null;
    return {
      policyId: row.slaPolicyId,
      policyName: row.policy.name,
      firstResponseDueAt: row.firstResponseDueAt,
      resolutionDueAt: row.resolutionDueAt,
      firstResponseAt: row.firstResponseAt,
      resolvedAt: row.resolvedAt,
      state: row.state
    };
  }
}
