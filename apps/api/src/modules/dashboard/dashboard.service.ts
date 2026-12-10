import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';

export interface DashboardSummary {
  openTickets: number;
  averageFirstResponseMinutes: number | null;
  breachingNow: number;
  resolvedToday: number;
  byStatus: Array<{ status: string; count: number }>;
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
  constructor(private readonly prisma: PrismaService) {}

  async summary(tenant: TenantContext): Promise<DashboardSummary> {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const where = { organizationId: tenant.organizationId, deletedAt: null };

    const [openTickets, resolvedToday, breachingNow, statusRows, responded, activity] = await Promise.all([
      this.prisma.scoped.ticket.count({ where: { ...where, status: { in: [...OPEN_STATUSES] } } }),
      this.prisma.scoped.ticket.count({ where: { ...where, resolvedAt: { gte: startOfDay } } }),
      this.prisma.scoped.slaTracking.count({
        where: { organizationId: tenant.organizationId, state: 'breached', resolvedAt: null, ticket: { deletedAt: null } }
      }),
      this.prisma.scoped.ticket.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.scoped.slaTracking.findMany({
        where: { organizationId: tenant.organizationId, firstResponseAt: { not: null }, ticket: { deletedAt: null } },
        select: { ticket: { select: { createdAt: true } }, firstResponseAt: true },
        orderBy: { firstResponseAt: 'desc' },
        take: 500
      }),
      this.prisma.scoped.ticketActivity.findMany({
        where: { organizationId: tenant.organizationId, ticket: { deletedAt: null } },
        orderBy: { createdAt: 'desc' },
        take: 8,
        include: { ticket: { select: { ticketNumber: true, subject: true } } }
      })
    ]);

    const minutes = responded
      .map((row) => (row.firstResponseAt ? (row.firstResponseAt.getTime() - row.ticket.createdAt.getTime()) / 60000 : null))
      .filter((value): value is number => value !== null && value >= 0);

    return {
      openTickets,
      resolvedToday,
      breachingNow,
      averageFirstResponseMinutes: minutes.length ? Math.round(minutes.reduce((total, value) => total + value, 0) / minutes.length) : null,
      byStatus: statusRows
        .map((row) => ({ status: row.status as string, count: row._count._all }))
        .sort((left, right) => right.count - left.count),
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
