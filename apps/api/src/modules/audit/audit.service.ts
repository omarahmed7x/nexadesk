import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';

export interface AuditEntry {
  /** Dotted verb in the past tense: `ticket.status_changed`, `customer.created`. */
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: Prisma.InputJsonValue | null;
  after?: Prisma.InputJsonValue | null;
  actorType?: 'user' | 'system';
}

export interface AuditLogRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorUserId: string | null;
  actorName: string | null;
  actorType: string;
  before: unknown;
  after: unknown;
  createdAt: Date;
}

export interface AuditLogList {
  items: AuditLogRow[];
  total: number;
}

export interface AuditFilters {
  action?: string;
  entityType?: string;
  entityId?: string;
  actorUserId?: string;
  from?: Date;
  to?: Date;
  limit: number;
  offset: number;
}

/**
 * The trail docs/04-security.md T-20 asks for. Two rules shape it:
 *
 * - Writing an entry never fails the request that caused it. Losing an audit line is bad;
 *   failing a ticket update because the audit table was unavailable is worse, so a failed write
 *   is logged and swallowed.
 * - The table is append-only at the grant level (no UPDATE, no DELETE for the app role), so
 *   nothing here offers a way to change or remove an entry.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(tenant: TenantContext, entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.scoped.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          actorUserId: tenant.userId || null,
          actorType: entry.actorType ?? 'user',
          action: entry.action,
          entityType: entry.entityType,
          entityId: entry.entityId ?? null,
          before: entry.before ?? Prisma.JsonNull,
          after: entry.after ?? Prisma.JsonNull
        }
      });
    } catch (caught) {
      this.logger.warn(`Audit entry ${entry.action} for ${entry.entityType} was not written: ${(caught as Error).message}`);
    }
  }

  async list(tenant: TenantContext, filters: AuditFilters): Promise<AuditLogList> {
    const where = {
      organizationId: tenant.organizationId,
      ...(filters.action ? { action: filters.action } : {}),
      ...(filters.entityType ? { entityType: filters.entityType } : {}),
      ...(filters.entityId ? { entityId: filters.entityId } : {}),
      ...(filters.actorUserId ? { actorUserId: filters.actorUserId } : {}),
      ...(filters.from || filters.to
        ? {
            createdAt: {
              ...(filters.from ? { gte: filters.from } : {}),
              ...(filters.to ? { lte: filters.to } : {})
            }
          }
        : {})
    };

    const [rows, total] = await Promise.all([
      this.prisma.scoped.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: filters.limit,
        skip: filters.offset
      }),
      this.prisma.scoped.auditLog.count({ where })
    ]);

    const actorIds = [...new Set(rows.map((row) => row.actorUserId).filter((id): id is string => Boolean(id)))];
    const actors =
      actorIds.length === 0
        ? []
        : await this.prisma.scoped.user.findMany({
            where: { id: { in: actorIds } },
            select: { id: true, fullName: true }
          });
    const names = new Map(actors.map((actor) => [actor.id, actor.fullName]));

    return {
      total,
      items: rows.map((row) => ({
        id: row.id,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        actorUserId: row.actorUserId,
        actorName: row.actorUserId ? names.get(row.actorUserId) ?? null : null,
        actorType: row.actorType,
        before: row.before,
        after: row.after,
        createdAt: row.createdAt
      }))
    };
  }

  /** The distinct actions actually recorded here, so the screen offers real filters. */
  async actions(tenant: TenantContext): Promise<string[]> {
    const rows = await this.prisma.scoped.auditLog.findMany({
      where: { organizationId: tenant.organizationId },
      distinct: ['action'],
      select: { action: true },
      orderBy: { action: 'asc' },
      take: 200
    });
    return rows.map((row) => row.action);
  }
}
