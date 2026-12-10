import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';
import { addWorkingMinutes, alwaysOnCalendar } from './business-calendar';
import { evaluateSla } from './sla-state';
import { isUniqueViolation } from './unique-violation';

export interface TicketSla {
  policyId: string;
  policyName: string;
  firstResponseDueAt: Date;
  resolutionDueAt: Date;
  firstResponseAt: Date | null;
  resolvedAt: Date | null;
  pausedAt: Date | null;
  totalPausedSeconds: number;
  state: string;
}

export interface SlaBreachRow {
  id: string;
  ticketId: string;
  ticketNumber: string;
  subject: string;
  breachType: string;
  dueAt: Date;
  breachedAt: Date;
  minutesOver: number;
  detectedBy: string;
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

  /**
   * The team's first public reply stops the first-response clock. Called from the same
   * transaction that records the message, so the clock and the message cannot disagree.
   */
  async markFirstResponse(tenant: TenantContext, ticketId: string): Promise<void> {
    const row = await this.prisma.scoped.slaTracking.findFirst({
      where: { ticketId, organizationId: tenant.organizationId },
      select: {
        id: true,
        firstResponseAt: true,
        firstResponseDueAt: true,
        resolvedAt: true,
        resolutionDueAt: true
      }
    });
    if (!row || row.firstResponseAt) return;

    const now = new Date();
    // A reply that lands after the deadline is still a breach. The sweep would record it only
    // if it happened to run while the ticket sat unanswered, so the reply records it too; the
    // unique key on (ticket, breach type) keeps the two writers from writing it twice.
    if (now > row.firstResponseDueAt) {
      try {
        await this.prisma.scoped.slaBreach.create({
          data: {
            organizationId: tenant.organizationId,
            ticketId,
            slaTrackingId: row.id,
            breachType: 'first_response',
            dueAt: row.firstResponseDueAt,
            breachedAt: now,
            minutesOver: Math.floor((now.getTime() - row.firstResponseDueAt.getTime()) / 60000),
            detectedBy: 'reply'
          }
        });
      } catch (caught) {
        if (!isUniqueViolation(caught)) throw caught;
      }
    }

    await this.prisma.scoped.slaTracking.update({
      where: { id: row.id },
      data: {
        firstResponseAt: now,
        // The only deadline left is the resolution one; a finished ticket keeps its final state.
        nextCheckAt: row.resolvedAt ? null : row.resolutionDueAt
      }
    });
  }

  /**
   * Waiting on the customer freezes the clocks when the policy asks for it (docs/06 §2,
   * SLA-T04/T05). While paused the sweep leaves the row alone, so nothing can breach in the
   * background for time the team was not working.
   */
  async pause(tenant: TenantContext, ticketId: string): Promise<void> {
    const row = await this.prisma.scoped.slaTracking.findFirst({
      where: { ticketId, organizationId: tenant.organizationId },
      select: { id: true, pausedAt: true, resolvedAt: true, policy: { select: { pauseOnPending: true } } }
    });
    if (!row || row.pausedAt || row.resolvedAt || !row.policy.pauseOnPending) return;

    await this.prisma.scoped.slaTracking.update({
      where: { id: row.id },
      data: { pausedAt: new Date(), nextCheckAt: null }
    });
  }

  /**
   * Resuming adds the paused time to both deadlines, exactly as SLA-T04 requires: the target
   * moves forward by however long the ticket was waiting, and the total is kept for reports.
   */
  async resume(tenant: TenantContext, ticketId: string): Promise<void> {
    const row = await this.prisma.scoped.slaTracking.findFirst({
      where: { ticketId, organizationId: tenant.organizationId },
      select: {
        id: true,
        pausedAt: true,
        totalPausedSeconds: true,
        firstResponseAt: true,
        firstResponseDueAt: true,
        resolutionDueAt: true,
        resolvedAt: true
      }
    });
    if (!row || !row.pausedAt) return;

    const now = new Date();
    const pausedSeconds = Math.max(0, Math.floor((now.getTime() - row.pausedAt.getTime()) / 1000));
    const shift = pausedSeconds * 1000;
    const firstResponseDueAt = new Date(row.firstResponseDueAt.getTime() + shift);
    const resolutionDueAt = new Date(row.resolutionDueAt.getTime() + shift);
    const state = evaluateSla(
      { firstResponseDueAt, resolutionDueAt, firstResponseAt: row.firstResponseAt, resolvedAt: row.resolvedAt },
      now
    );

    await this.prisma.scoped.slaTracking.update({
      where: { id: row.id },
      data: {
        pausedAt: null,
        totalPausedSeconds: row.totalPausedSeconds + pausedSeconds,
        firstResponseDueAt,
        resolutionDueAt,
        // The state is re-read on resume; a breach this uncovers is written by the next sweep.
        state: state.state,
        nextCheckAt: state.nextCheckAt
      }
    });
  }

  /**
   * Resolving or closing a ticket finishes both clocks; reopening clears the finish so the
   * next sweep evaluates the deadlines again. Deadlines themselves are never moved.
   */
  async syncResolution(tenant: TenantContext, ticketId: string, resolvedAt: Date | null): Promise<void> {
    const row = await this.prisma.scoped.slaTracking.findFirst({
      where: { ticketId, organizationId: tenant.organizationId },
      select: { id: true, firstResponseAt: true, firstResponseDueAt: true }
    });
    if (!row) return;

    await this.prisma.scoped.slaTracking.update({
      where: { id: row.id },
      data: resolvedAt
        ? { resolvedAt, state: 'met', nextCheckAt: null }
        : { resolvedAt: null, state: 'ok', nextCheckAt: row.firstResponseAt ? null : row.firstResponseDueAt }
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
      pausedAt: row.pausedAt,
      totalPausedSeconds: row.totalPausedSeconds,
      state: row.state
    };
  }

  /** The breach log a report reads: newest first, optionally inside one date range. */
  async listBreaches(
    tenant: TenantContext,
    filter: { from?: Date; to?: Date; limit: number }
  ): Promise<SlaBreachRow[]> {
    const rows = await this.prisma.scoped.slaBreach.findMany({
      where: {
        organizationId: tenant.organizationId,
        ...(filter.from || filter.to
          ? {
              breachedAt: {
                ...(filter.from ? { gte: filter.from } : {}),
                ...(filter.to ? { lte: filter.to } : {})
              }
            }
          : {})
      },
      orderBy: { breachedAt: 'desc' },
      take: filter.limit,
      include: { ticket: { select: { ticketNumber: true, subject: true } } }
    });

    return rows.map((row) => ({
      id: row.id,
      ticketId: row.ticketId,
      ticketNumber: row.ticket.ticketNumber,
      subject: row.ticket.subject,
      breachType: row.breachType,
      dueAt: row.dueAt,
      breachedAt: row.breachedAt,
      minutesOver: row.minutesOver,
      detectedBy: row.detectedBy
    }));
  }
}
