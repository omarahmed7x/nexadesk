import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CsatService } from '../csat/csat.service';
import type { TenantContext } from '../../database/tenant-context';
import { ticketScopeAnd } from '../tickets/ticket-scope';

export interface DashboardSummary {
  openTickets: number;
  averageFirstResponseMinutes: number | null;
  breachingNow: number;
  resolvedToday: number;
  byStatus: Array<{ status: string; count: number }>;
  /** The rating answers of the last 30 days (docs/09 §5, CSAT-05). Null average means nobody answered. */
  csat: { responses: number; average: number | null; satisfactionPercent: number | null };
  recentActivity: Array<{ id: string; ticketId: string; ticketNumber: string; subject: string; action: string; field: string | null; fromValue: string | null; toValue: string | null; at: Date }>;
}

const OPEN_STATUSES = ['open', 'in_progress', 'pending', 'reopened'] as const;

/**
 * The numbers the home screen shows (docs/09-ui-spec.md §5). Every one is counted from the
 * ticket and SLA tables on request, so what a screen shows and what the database holds cannot
 * drift apart, and there is no cache to forget to invalidate.
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly csat: CsatService
  ) {}

  async summary(tenant: TenantContext): Promise<DashboardSummary> {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const where = { organizationId: tenant.organizationId, deletedAt: null, ...ticketScopeAnd(tenant) };

    const [openTickets, resolvedToday, breachingNow, statusRows, firstResponseAverage, respondedTicketAverage, activity] = await Promise.all([
      this.prisma.scoped.ticket.count({ where: { ...where, status: { in: [...OPEN_STATUSES] } } }),
      this.prisma.scoped.ticket.count({ where: { ...where, resolvedAt: { gte: startOfDay } } }),
      this.prisma.scoped.slaTracking.count({
        where: {
          organizationId: tenant.organizationId,
          state: 'breached',
          resolvedAt: null,
          ticket: { deletedAt: null, ...ticketScopeAnd(tenant) }
        }
      }),
      this.prisma.scoped.ticket.groupBy({ by: ['status'], where, _count: { _all: true } }),
      // The mean first response is an average of a difference, so it is read as the difference of
      // two averages over the same rows: every SLA row belongs to exactly one ticket (ticket_id is
      // unique), so the two aggregates cover the same set and the arithmetic is exact. This used to
      // average the newest 500 rows and present that as the average.
      this.prisma.scoped.slaTracking.aggregate({
        where: {
          organizationId: tenant.organizationId,
          firstResponseAt: { not: null },
          ticket: { deletedAt: null, ...ticketScopeAnd(tenant) }
        },
        _avg: { firstResponseAt: true }
      }),
      this.prisma.scoped.ticket.aggregate({
        where: { ...where, slaTracking: { is: { firstResponseAt: { not: null } } } },
        _avg: { createdAt: true }
      }),
      this.prisma.scoped.ticketActivity.findMany({
        where: { organizationId: tenant.organizationId, ticket: { deletedAt: null } },
        orderBy: { createdAt: 'desc' },
        take: 8,
        include: { ticket: { select: { ticketNumber: true, subject: true } } }
      })
    ]);

    const answeredAt = firstResponseAverage._avg.firstResponseAt;
    const raisedAt = respondedTicketAverage._avg.createdAt;
    const averageFirstResponseMinutes =
      answeredAt && raisedAt
        ? Math.max(0, Math.round((answeredAt.getTime() - raisedAt.getTime()) / 60000))
        : null;

    const to = new Date();
    const csat = await this.csat.summary(tenant, { from: new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000), to });

    return {
      openTickets,
      resolvedToday,
      breachingNow,
      averageFirstResponseMinutes,
      byStatus: statusRows
        .map((row) => ({ status: row.status as string, count: row._count._all }))
        .sort((left, right) => right.count - left.count),
      csat,
      recentActivity: activity.map((row) => ({
        id: row.id,
        ticketId: row.ticketId,
        ticketNumber: row.ticket.ticketNumber,
        subject: row.ticket.subject,
        action: row.action,
        field: row.field,
        fromValue: row.fromValue,
        toValue: row.toValue,
        at: row.createdAt
      }))
    };
  }
}
