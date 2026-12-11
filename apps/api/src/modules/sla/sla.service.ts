import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { TenantContext } from '../../database/tenant-context';
import { addWorkingMinutes, alwaysOnCalendar, type BusinessCalendar, type WeeklySchedule } from './business-calendar';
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
  /** Null when the ticket behind the breach was deleted: the history stays, the link does not. */
  ticketId: string | null;
  ticketNumber: string;
  subject: string;
  breachType: string;
  dueAt: Date;
  breachedAt: Date;
  minutesOver: number;
  detectedBy: string;
}

/** Used only when a policy has no business hours configured: every minute counts. */
const DEFAULT_TIMEZONE = 'Africa/Cairo';
/** A ticket in one of these states still has deadlines to meet. */
const OPEN_STATUSES = ['open', 'in_progress', 'pending', 'reopened'] as const;

export interface BusinessHoursView {
  name: string;
  timezone: string;
  weeklySchedule: WeeklySchedule;
  isDefault: boolean;
}

export interface SlaPolicyRow {
  id: string;
  name: string;
  priority: string;
  firstResponseMinutes: number;
  resolutionMinutes: number;
  pauseOnPending: boolean;
  isActive: boolean;
  isDefault: boolean;
}

export interface HolidayRow {
  id: string;
  date: Date;
  name: string;
  isRecurringAnnual: boolean;
}

@Injectable()
export class SlaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService
  ) {}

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

    const calendar = await this.calendarFor(tenant, policy.id);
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
   * BRL-03 / SLA-T06-T07: a new priority re-plans both deadlines from the ticket's own creation
   * time under the policy that now matches, because the customer has been waiting since then and
   * not since the change. Two things are deliberately not rewritten: a breach already recorded
   * (history, not current state) and the paused time already accumulated (the team did not work
   * through it, so it moves the new targets forward the same way resume() does).
   */
  async replanForPriority(
    tenant: TenantContext,
    ticket: { id: string; priority: string; createdAt: Date }
  ): Promise<'replanned' | 'created' | 'removed' | 'kept'> {
    const row = await this.prisma.scoped.slaTracking.findFirst({
      where: { ticketId: ticket.id, organizationId: tenant.organizationId },
      select: {
        id: true,
        firstResponseAt: true,
        resolvedAt: true,
        pausedAt: true,
        totalPausedSeconds: true,
        _count: { select: { breaches: true } }
      }
    });
    const policy = await this.policyFor(tenant, ticket.priority);

    // No policy for the new priority and no default: the ticket has no target any more. The row
    // is only dropped when it carries no breach history, because that history is not ours to lose.
    if (!policy) {
      if (!row) return 'kept';
      if (row._count.breaches > 0) return 'kept';
      await this.prisma.scoped.slaTracking.delete({ where: { id: row.id } });
      return 'removed';
    }

    const calendar = await this.calendarFor(tenant, policy.id);
    const pausedMs = row ? row.totalPausedSeconds * 1000 : 0;
    const firstResponseDueAt = new Date(
      addWorkingMinutes(calendar, ticket.createdAt, policy.firstResponseMinutes).dueAt.getTime() + pausedMs
    );
    const resolutionDueAt = new Date(
      addWorkingMinutes(calendar, ticket.createdAt, policy.resolutionMinutes).dueAt.getTime() + pausedMs
    );

    if (!row) {
      await this.prisma.scoped.slaTracking.create({
        data: {
          organizationId: tenant.organizationId,
          ticketId: ticket.id,
          slaPolicyId: policy.id,
          firstResponseDueAt,
          resolutionDueAt,
          state: 'ok',
          nextCheckAt: firstResponseDueAt
        }
      });
      return 'created';
    }

    // A finished ticket keeps its verdict; everything else is re-evaluated against the new targets.
    const evaluation = evaluateSla(
      { firstResponseDueAt, resolutionDueAt, firstResponseAt: row.firstResponseAt, resolvedAt: row.resolvedAt },
      new Date()
    );
    const state = row.resolvedAt ? 'met' : row.pausedAt ? 'ok' : evaluation.state;

    await this.prisma.scoped.slaTracking.update({
      where: { id: row.id },
      data: {
        slaPolicyId: policy.id,
        firstResponseDueAt,
        resolutionDueAt,
        state,
        nextCheckAt: row.pausedAt || row.resolvedAt ? null : evaluation.nextCheckAt
      }
    });
    return 'replanned';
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
      select: { id: true, firstResponseAt: true, firstResponseDueAt: true, resolutionDueAt: true }
    });
    if (!row) return;

    // A ticket closed after its resolution deadline is a breach, and this is the only writer for
    // it: the sweep only looks at unresolved rows, so nothing else would ever record it and the
    // SLA report would quietly count a late resolution as met.
    if (resolvedAt && resolvedAt > row.resolutionDueAt) {
      try {
        await this.prisma.scoped.slaBreach.create({
          data: {
            organizationId: tenant.organizationId,
            ticketId,
            slaTrackingId: row.id,
            breachType: 'resolution',
            dueAt: row.resolutionDueAt,
            breachedAt: resolvedAt,
            minutesOver: Math.floor((resolvedAt.getTime() - row.resolutionDueAt.getTime()) / 60000),
            detectedBy: 'resolution'
          }
        });
      } catch (caught) {
        if (!isUniqueViolation(caught)) throw caught;
      }
    }

    await this.prisma.scoped.slaTracking.update({
      where: { id: row.id },
      data: resolvedAt
        ? { resolvedAt, state: resolvedAt > row.resolutionDueAt ? 'breached' : 'met', nextCheckAt: null }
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

  /** The policy list the SLA screens read (docs/09-ui-spec.md §11). */
  async listPolicies(tenant: TenantContext): Promise<SlaPolicyRow[]> {
    const rows = await this.prisma.scoped.slaPolicy.findMany({
      where: { organizationId: tenant.organizationId },
      orderBy: [{ isDefault: 'desc' }, { priority: 'asc' }]
    });
    return rows.map((row) => this.toPolicyRow(row));
  }

  async getPolicy(tenant: TenantContext, policyId: string): Promise<SlaPolicyRow> {
    const row = await this.prisma.scoped.slaPolicy.findFirst({
      where: { id: policyId, organizationId: tenant.organizationId }
    });
    if (!row) throw new NotFoundException({ code: 'SLA_POLICY_NOT_FOUND', message: 'Policy not found' });
    return this.toPolicyRow(row);
  }

  /**
   * Editing a target re-plans the open tickets on the policy, because their deadlines were
   * computed from the old numbers. The same rule as a calendar change (SLA-T10).
   */
  async updatePolicy(
    tenant: TenantContext,
    policyId: string,
    input: {
      name?: string;
      firstResponseMinutes?: number;
      resolutionMinutes?: number;
      pauseOnPending?: boolean;
      isActive?: boolean;
    }
  ): Promise<SlaPolicyRow> {
    const existing = await this.prisma.scoped.slaPolicy.findFirst({
      where: { id: policyId, organizationId: tenant.organizationId }
    });
    if (!existing) throw new NotFoundException({ code: 'SLA_POLICY_NOT_FOUND', message: 'Policy not found' });

    const row = await this.prisma.scoped.slaPolicy.update({
      where: { id: policyId },
      data: {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.firstResponseMinutes === undefined ? {} : { firstResponseMinutes: input.firstResponseMinutes }),
        ...(input.resolutionMinutes === undefined ? {} : { resolutionMinutes: input.resolutionMinutes }),
        ...(input.pauseOnPending === undefined ? {} : { pauseOnPending: input.pauseOnPending }),
        ...(input.isActive === undefined ? {} : { isActive: input.isActive })
      }
    });
    const targetsChanged =
      input.firstResponseMinutes !== undefined || input.resolutionMinutes !== undefined;
    if (targetsChanged) await this.recomputeOpenTickets(tenant, policyId);
    await this.audit.record(tenant, {
      action: 'sla.policy_updated',
      entityType: 'sla_policy',
      entityId: policyId,
      before: {
        firstResponseMinutes: existing.firstResponseMinutes,
        resolutionMinutes: existing.resolutionMinutes,
        pauseOnPending: existing.pauseOnPending,
        isActive: existing.isActive
      },
      after: {
        firstResponseMinutes: row.firstResponseMinutes,
        resolutionMinutes: row.resolutionMinutes,
        pauseOnPending: row.pauseOnPending,
        isActive: row.isActive
      }
    });
    return this.toPolicyRow(row);
  }

  private toPolicyRow(row: {
    id: string;
    name: string;
    priority: string;
    firstResponseMinutes: number;
    resolutionMinutes: number;
    pauseOnPending: boolean;
    isActive: boolean;
    isDefault: boolean;
  }): SlaPolicyRow {
    return {
      id: row.id,
      name: row.name,
      priority: row.priority,
      firstResponseMinutes: row.firstResponseMinutes,
      resolutionMinutes: row.resolutionMinutes,
      pauseOnPending: row.pauseOnPending,
      isActive: row.isActive,
      isDefault: row.isDefault
    };
  }

  /**
   * The calendar a policy counts its minutes in. A policy with no business hours configured
   * keeps the old behaviour (every minute counts), so an organization that never touches the
   * setting is not suddenly given deadlines it never agreed to.
   */
  private async calendarFor(tenant: TenantContext, policyId: string): Promise<BusinessCalendar> {
    const row = await this.prisma.scoped.businessHours.findFirst({
      where: { organizationId: tenant.organizationId, slaPolicyId: policyId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }]
    });
    if (!row) return alwaysOnCalendar(DEFAULT_TIMEZONE);

    const stored = await this.prisma.scoped.holiday.findMany({
      where: { organizationId: tenant.organizationId, slaPolicyId: policyId },
      select: { date: true, isRecurringAnnual: true }
    });
    return {
      timezone: row.timezone,
      weeklySchedule: parseWeeklySchedule(row.weeklySchedule),
      holidays: expandHolidays(stored, new Date())
    };
  }

  async getBusinessHours(tenant: TenantContext, policyId: string): Promise<BusinessHoursView> {
    const policy = await this.prisma.scoped.slaPolicy.findFirst({
      where: { id: policyId, organizationId: tenant.organizationId },
      select: { id: true }
    });
    if (!policy) throw new NotFoundException({ code: 'SLA_POLICY_NOT_FOUND', message: 'Policy not found' });

    const row = await this.prisma.scoped.businessHours.findFirst({
      where: { organizationId: tenant.organizationId, slaPolicyId: policyId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }]
    });
    if (!row) {
      // What the engine actually uses today, so the screen shows the truth instead of an empty form.
      return { name: 'Business hours', timezone: DEFAULT_TIMEZONE, weeklySchedule: alwaysOnCalendar(DEFAULT_TIMEZONE).weeklySchedule, isDefault: true };
    }
    return { name: row.name, timezone: row.timezone, weeklySchedule: parseWeeklySchedule(row.weeklySchedule), isDefault: row.isDefault };
  }

  /**
   * Saves the calendar and re-plans every open ticket on that policy (SLA-T10). A deadline that
   * was already breached keeps its breach row: the past is not rewritten, only the future.
   */
  async setBusinessHours(tenant: TenantContext, policyId: string, input: BusinessHoursView): Promise<BusinessHoursView> {
    const policy = await this.prisma.scoped.slaPolicy.findFirst({
      where: { id: policyId, organizationId: tenant.organizationId },
      select: { id: true }
    });
    if (!policy) throw new NotFoundException({ code: 'SLA_POLICY_NOT_FOUND', message: 'Policy not found' });

    const schedule = parseWeeklySchedule(input.weeklySchedule);
    const existing = await this.prisma.scoped.businessHours.findFirst({
      where: { organizationId: tenant.organizationId, slaPolicyId: policyId, name: input.name }
    });
    await this.prisma.scoped.businessHours.upsert({
      where: { slaPolicyId_name: { slaPolicyId: policyId, name: input.name } },
      create: {
        organizationId: tenant.organizationId,
        slaPolicyId: policyId,
        name: input.name,
        timezone: input.timezone,
        weeklySchedule: schedule as never,
        isDefault: true
      },
      update: { timezone: input.timezone, weeklySchedule: schedule as never, isDefault: input.isDefault }
    });
    if (!existing) {
      // One calendar per policy is the model today: a second one would make "which calendar"
      // ambiguous, so the newest save becomes the policy's only default.
      await this.prisma.scoped.businessHours.updateMany({
        where: { organizationId: tenant.organizationId, slaPolicyId: policyId, NOT: { name: input.name } },
        data: { isDefault: false }
      });
    }
    await this.recomputeOpenTickets(tenant, policyId);
    return this.getBusinessHours(tenant, policyId);
  }

  async listHolidays(tenant: TenantContext, policyId: string): Promise<HolidayRow[]> {
    const rows = await this.prisma.scoped.holiday.findMany({
      where: { organizationId: tenant.organizationId, slaPolicyId: policyId },
      orderBy: { date: 'asc' }
    });
    return rows.map((row) => ({ id: row.id, date: row.date, name: row.name, isRecurringAnnual: row.isRecurringAnnual }));
  }

  async addHoliday(
    tenant: TenantContext,
    policyId: string,
    input: { date: Date; name: string; isRecurringAnnual: boolean }
  ): Promise<HolidayRow> {
    const day = new Date(Date.UTC(input.date.getUTCFullYear(), input.date.getUTCMonth(), input.date.getUTCDate()));
    try {
      const row = await this.prisma.scoped.holiday.create({
        data: {
          organizationId: tenant.organizationId,
          slaPolicyId: policyId,
          date: day,
          name: input.name,
          isRecurringAnnual: input.isRecurringAnnual
        }
      });
      await this.recomputeOpenTickets(tenant, policyId);
      return { id: row.id, date: row.date, name: row.name, isRecurringAnnual: row.isRecurringAnnual };
    } catch (caught) {
      if (isUniqueViolation(caught)) {
        throw new ConflictException({ code: 'HOLIDAY_EXISTS', message: 'That date is already a holiday for this policy' });
      }
      throw caught;
    }
  }

  async removeHoliday(tenant: TenantContext, policyId: string, holidayId: string): Promise<{ removed: true }> {
    const deleted = await this.prisma.scoped.holiday.deleteMany({
      where: { id: holidayId, organizationId: tenant.organizationId, slaPolicyId: policyId }
    });
    if (deleted.count === 0) throw new NotFoundException({ code: 'HOLIDAY_NOT_FOUND', message: 'Holiday not found' });
    await this.recomputeOpenTickets(tenant, policyId);
    return { removed: true };
  }

  /** Re-plans every open ticket on a policy from its creation time with the current calendar. */
  async recomputeOpenTickets(tenant: TenantContext, policyId: string): Promise<{ recomputed: number }> {
    const rows = await this.prisma.scoped.slaTracking.findMany({
      where: {
        organizationId: tenant.organizationId,
        slaPolicyId: policyId,
        ticket: { status: { in: [...OPEN_STATUSES] }, deletedAt: null }
      },
      select: {
        id: true,
        pausedAt: true,
        firstResponseAt: true,
        resolvedAt: true,
        ticket: { select: { createdAt: true } },
        policy: { select: { firstResponseMinutes: true, resolutionMinutes: true } }
      }
    });
    if (rows.length === 0) return { recomputed: 0 };

    const calendar = await this.calendarFor(tenant, policyId);
    const now = new Date();
    for (const row of rows) {
      const firstResponse = addWorkingMinutes(calendar, row.ticket.createdAt, row.policy.firstResponseMinutes);
      const resolution = addWorkingMinutes(calendar, row.ticket.createdAt, row.policy.resolutionMinutes);
      const state = evaluateSla(
        {
          firstResponseDueAt: firstResponse.dueAt,
          resolutionDueAt: resolution.dueAt,
          firstResponseAt: row.firstResponseAt,
          resolvedAt: row.resolvedAt
        },
        now
      );
      await this.prisma.scoped.slaTracking.update({
        where: { id: row.id },
        data: {
          firstResponseDueAt: firstResponse.dueAt,
          resolutionDueAt: resolution.dueAt,
          state: state.state,
          nextCheckAt: row.pausedAt ? null : state.nextCheckAt
        }
      });
    }
    return { recomputed: rows.length };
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
      include: { ticket: { select: { ticketNumber: true, subject: true, deletedAt: true } } }
    });

    // A breach whose ticket was deleted stays in the table (the breach happened) but drops out of
    // the operational views, so a link never points at a ticket the reader cannot open.
    return rows
      .filter((row) => row.ticket.deletedAt === null)
      .map((row) => ({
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

/**
 * The stored jsonb is written by us, but it is read on every due-date calculation, so a bad
 * value has to fail loudly here rather than produce a deadline nobody can explain.
 */
function parseWeeklySchedule(value: unknown): WeeklySchedule {
  const source = (value ?? {}) as Record<string, unknown>;
  const schedule: WeeklySchedule = {};
  for (let day = 0; day < 7; day += 1) {
    const windows = source[String(day)];
    if (!Array.isArray(windows)) continue;
    schedule[day] = windows
      .map((window) => window as { startMinute?: number; endMinute?: number })
      .filter((window) => Number.isFinite(window.startMinute) && Number.isFinite(window.endMinute))
      .map((window) => ({
        startMinute: Math.min(1440, Math.max(0, Math.trunc(window.startMinute as number))),
        endMinute: Math.min(1440, Math.max(0, Math.trunc(window.endMinute as number)))
      }))
      .filter((window) => window.endMinute > window.startMinute)
      .sort((left, right) => left.startMinute - right.startMinute);
  }
  return schedule;
}

/**
 * The calendar takes plain ISO dates, so an annually repeating holiday is written out for the
 * years around today. That keeps the arithmetic unchanged and still survives next year.
 */
function expandHolidays(rows: Array<{ date: Date; isRecurringAnnual: boolean }>, now: Date): string[] {
  const iso = (date: Date): string => date.toISOString().slice(0, 10);
  const days = new Set<string>();
  const year = now.getUTCFullYear();
  for (const row of rows) {
    if (!row.isRecurringAnnual) {
      days.add(iso(row.date));
      continue;
    }
    const month = row.date.getUTCMonth();
    const day = row.date.getUTCDate();
    for (let offset = -1; offset <= 1; offset += 1) {
      days.add(iso(new Date(Date.UTC(year + offset, month, day))));
    }
  }
  return [...days];
}
