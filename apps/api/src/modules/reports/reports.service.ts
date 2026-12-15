import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { csvFilename, toCsv } from './csv';
import type { TenantContext } from '../../database/tenant-context';
import type { Prisma } from '@prisma/client';
import { ticketScopeAnd } from '../tickets/ticket-scope';

export interface ReportRange {
  from: Date;
  to: Date;
}

export interface TicketsReport {
  range: { from: Date; to: Date };
  created: number;
  resolved: number;
  byStatus: Array<{ status: string; count: number }>;
  byPriority: Array<{ priority: string; count: number }>;
  byDay: Array<{ day: string; created: number; resolved: number }>;
}

export interface SlaReport {
  range: { from: Date; to: Date };
  tracked: number;
  met: number;
  breached: number;
  compliancePercent: number;
  byPriority: Array<{ priority: string; tracked: number; breached: number; compliancePercent: number }>;
  breachesByType: Array<{ breachType: string; count: number }>;
}

/**
 * The report numbers (docs/07-api.md, docs/09-ui-spec.md §12).
 *
 * Everything is counted from the ticket and SLA tables in the requested window; nothing is cached
 * and nothing is estimated, so a number on the screen can always be traced back to rows.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The report scope (docs/05 §3). `reports.view` is the organization-wide right and keeps the
   * ticket data scope (owner and admin see everything, a manager their departments). A member who
   * only holds `reports.view.own` gets the strictest reading: the tickets assigned to them, never
   * the unassigned queue of their department, because a report is a summary and a summary of a
   * queue the member does not own would leak who is waiting.
   */
  private scopeFor(tenant: TenantContext): Prisma.TicketWhereInput {
    if (tenant.permissions.has('reports.view')) return ticketScopeAnd(tenant);
    if (tenant.permissions.has('reports.view.own')) {
      return { AND: [{ assignedMembershipId: tenant.membershipId }] };
    }
    return { AND: [{ assignedMembershipId: tenant.membershipId }] };
  }

  async tickets(tenant: TenantContext, range: ReportRange): Promise<TicketsReport> {
    const where = {
      organizationId: tenant.organizationId,
      deletedAt: null,
      createdAt: { gte: range.from, lte: range.to },
      // The report counts the tickets the caller may see, not the whole organization
      // (docs/05 §3: the scope applies to reports and counters, not only to the list).
      ...this.scopeFor(tenant)
    };
    const rows = await this.prisma.scoped.ticket.findMany({
      where,
      select: { status: true, priority: true, createdAt: true, resolvedAt: true }
    });
    const resolvedRows = await this.prisma.scoped.ticket.findMany({
      where: {
        organizationId: tenant.organizationId,
        deletedAt: null,
        resolvedAt: { gte: range.from, lte: range.to },
        ...this.scopeFor(tenant)
      },
      select: { resolvedAt: true }
    });

    const byStatus = new Map<string, number>();
    const byPriority = new Map<string, number>();
    const byDay = new Map<string, { created: number; resolved: number }>();
    const dayKey = (date: Date): string => date.toISOString().slice(0, 10);

    for (const row of rows) {
      byStatus.set(row.status, (byStatus.get(row.status) ?? 0) + 1);
      byPriority.set(row.priority, (byPriority.get(row.priority) ?? 0) + 1);
      const key = dayKey(row.createdAt);
      const bucket = byDay.get(key) ?? { created: 0, resolved: 0 };
      bucket.created += 1;
      byDay.set(key, bucket);
    }
    for (const row of resolvedRows) {
      if (!row.resolvedAt) continue;
      const key = dayKey(row.resolvedAt);
      const bucket = byDay.get(key) ?? { created: 0, resolved: 0 };
      bucket.resolved += 1;
      byDay.set(key, bucket);
    }

    return {
      range,
      created: rows.length,
      resolved: resolvedRows.length,
      byStatus: [...byStatus.entries()].map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count),
      byPriority: [...byPriority.entries()].map(([priority, count]) => ({ priority, count })).sort((a, b) => b.count - a.count),
      byDay: [...byDay.entries()]
        .map(([day, bucket]) => ({ day, created: bucket.created, resolved: bucket.resolved }))
        .sort((a, b) => a.day.localeCompare(b.day))
    };
  }

  /**
   * SLA compliance, counted from the breach log so the totals on the screen can never disagree
   * with the breach list underneath them: a tracked ticket counts as breached when it has at least
   * one breach row in the window, and as met otherwise. The percentage is met over tracked,
   * rounded to one decimal. `breachesByType` counts the breach rows themselves, so one ticket can
   * appear under two types.
   */
  async sla(tenant: TenantContext, range: ReportRange): Promise<SlaReport> {
    const tracked = await this.prisma.scoped.slaTracking.findMany({
      // The SLA report is a ticket report: the same scope applies to it (docs/05 §3).
      where: {
        organizationId: tenant.organizationId,
        createdAt: { lte: range.to },
        ticket: { ...this.scopeFor(tenant) }
      },
      select: {
        state: true,
        ticketId: true,
        firstResponseAt: true,
        firstResponseDueAt: true,
        ticket: { select: { priority: true, deletedAt: true } }
      }
    });
    const live = tracked.filter((row) => row.ticket.deletedAt === null);

    const breaches = await this.prisma.scoped.slaBreach.findMany({
      where: {
        organizationId: tenant.organizationId,
        breachedAt: { gte: range.from, lte: range.to },
        ticket: { ...this.scopeFor(tenant) }
      },
      select: { breachType: true, ticketId: true }
    });
    const breachedTicketIds = new Set(breaches.map((row) => row.ticketId));

    const byPriority = new Map<string, { tracked: number; breached: number }>();
    let met = 0;
    let breached = 0;
    for (const row of live) {
      const priority = row.ticket.priority;
      const bucket = byPriority.get(priority) ?? { tracked: 0, breached: 0 };
      bucket.tracked += 1;
      if (breachedTicketIds.has(row.ticketId)) {
        bucket.breached += 1;
        breached += 1;
      } else {
        met += 1;
      }
      byPriority.set(priority, bucket);
    }

    const byType = new Map<string, number>();
    for (const row of breaches) byType.set(row.breachType, (byType.get(row.breachType) ?? 0) + 1);

    const percent = (part: number, whole: number): number => (whole === 0 ? 0 : Math.round((part / whole) * 1000) / 10);

    return {
      range,
      tracked: live.length,
      met,
      breached,
      compliancePercent: percent(met, live.length),
      byPriority: [...byPriority.entries()]
        .map(([priority, bucket]) => ({
          priority,
          tracked: bucket.tracked,
          breached: bucket.breached,
          compliancePercent: percent(bucket.tracked - bucket.breached, bucket.tracked)
        }))
        .sort((a, b) => b.tracked - a.tracked),
      breachesByType: [...byType.entries()].map(([breachType, count]) => ({ breachType, count })).sort((a, b) => b.count - a.count)
    };
  }

  /**
   * The ticket report as CSV (docs/07-api.md). The rows come from `tickets()` itself, so the file
   * and the screen can never disagree: the first row is the window total, the rest are the days
   * that had activity.
   */
  async ticketsCsv(tenant: TenantContext, range: ReportRange): Promise<{ filename: string; body: string }> {
    const report = await this.tickets(tenant, range);
    const rows: Array<Array<string | number>> = [
      ['day', 'created', 'resolved'],
      ['ALL', report.created, report.resolved],
      ...report.byDay.map((day) => [day.day, day.created, day.resolved] as Array<string | number>)
    ];
    return { filename: csvFilename('tickets', range.to), body: toCsv(rows) };
  }

  /** The SLA report as CSV: one `ALL` row with the window totals, then a row per priority. */
  async slaCsv(tenant: TenantContext, range: ReportRange): Promise<{ filename: string; body: string }> {
    const report = await this.sla(tenant, range);
    const rows: Array<Array<string | number>> = [
      ['priority', 'tracked', 'breached', 'compliance_percent'],
      ['ALL', report.tracked, report.breached, report.compliancePercent],
      ...report.byPriority.map(
        (row) => [row.priority, row.tracked, row.breached, row.compliancePercent] as Array<string | number>
      )
    ];
    return { filename: csvFilename('sla', range.to), body: toCsv(rows) };
  }
}
