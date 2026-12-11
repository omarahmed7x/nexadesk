import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PlatformPrismaService } from './platform-prisma.service';

export interface PlatformAuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
}

export interface PlatformAuditRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorUserId: string | null;
  actorName: string | null;
  before: unknown;
  after: unknown;
  createdAt: Date;
}

export interface PlatformAuditFilters {
  action?: string;
  entityType?: string;
  limit: number;
  offset: number;
}

/**
 * The platform's own trail. Same two rules as the tenant one: writing an entry never fails the
 * action that caused it, and the table is append-only at the grant level.
 */
@Injectable()
export class PlatformAuditService {
  private readonly logger = new Logger(PlatformAuditService.name);

  constructor(private readonly platform: PlatformPrismaService) {}

  async record(actorUserId: string, entry: PlatformAuditEntry): Promise<void> {
    try {
      await this.platform.withPlatform(actorUserId, (tx) =>
        tx.platformAuditLog.create({
          data: {
            actorUserId,
            action: entry.action,
            entityType: entry.entityType,
            entityId: entry.entityId ?? null,
            before: entry.before ?? Prisma.JsonNull,
            after: entry.after ?? Prisma.JsonNull
          }
        })
      );
    } catch (caught) {
      this.logger.warn(`Platform audit entry ${entry.action} was not written: ${(caught as Error).message}`);
    }
  }

  async list(filters: PlatformAuditFilters): Promise<{ items: PlatformAuditRow[]; total: number }> {
    const where: Prisma.PlatformAuditLogWhereInput = {
      ...(filters.action ? { action: filters.action } : {}),
      ...(filters.entityType ? { entityType: filters.entityType } : {})
    };
    // The actor name comes from a join, so the trail reads as "who", not as a uuid.
    const actorId = '00000000-0000-0000-0000-000000000000';
    const { rows, total } = await this.platform.withPlatform(actorId, async (tx) => {
      const items = await tx.platformAuditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: filters.limit,
        skip: filters.offset,
        include: { actor: { select: { fullName: true } } }
      });
      const count = await tx.platformAuditLog.count({ where });
      return { rows: items, total: count };
    });

    return {
      items: rows.map((row) => ({
        id: row.id,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        actorUserId: row.actorUserId,
        actorName: row.actor?.fullName ?? null,
        before: row.before,
        after: row.after,
        createdAt: row.createdAt
      })),
      total
    };
  }

  /** The distinct actions actually recorded, so the screen offers real filters. */
  async actions(): Promise<string[]> {
    const rows = await this.platform.withPlatform('00000000-0000-0000-0000-000000000000', (tx) =>
      tx.platformAuditLog.findMany({ distinct: ['action'], select: { action: true }, orderBy: { action: 'asc' } })
    );
    return rows.map((row) => row.action);
  }
}
