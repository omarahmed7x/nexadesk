import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';

export interface NotificationRow {
  id: string;
  type: string;
  titleKey: string;
  bodyParams: Record<string, unknown>;
  entityType: string | null;
  entityId: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export interface CreateNotificationInput {
  recipientUserIds: string[];
  type: 'conversation_message' | 'conversation_assigned' | 'ticket_assigned' | 'ticket_status_changed' | 'system';
  titleKey: string;
  bodyParams?: Record<string, unknown>;
  entityType?: string | null;
  entityId?: string | null;
}

const RETENTION_DAYS = 90;

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(tenant: TenantContext, query: { limit: number; unreadOnly?: boolean }): Promise<{ items: NotificationRow[]; unreadCount: number }> {
    const where: Prisma.NotificationWhereInput = {
      organizationId: tenant.organizationId,
      recipientUserId: tenant.userId,
      ...(query.unreadOnly ? { readAt: null } : {})
    };
    const [rows, unreadCount] = await Promise.all([
      this.prisma.scoped.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: query.limit
      }),
      this.prisma.scoped.notification.count({
        where: { organizationId: tenant.organizationId, recipientUserId: tenant.userId, readAt: null }
      })
    ]);
    return { items: rows.map((row) => this.toRow(row)), unreadCount };
  }

  async unreadCount(tenant: TenantContext): Promise<{ unreadCount: number }> {
    const unreadCount = await this.prisma.scoped.notification.count({
      where: { organizationId: tenant.organizationId, recipientUserId: tenant.userId, readAt: null }
    });
    return { unreadCount };
  }

  async markRead(tenant: TenantContext, id: string): Promise<NotificationRow> {
    const row = await this.prisma.scoped.notification.findFirst({
      where: { id, organizationId: tenant.organizationId, recipientUserId: tenant.userId }
    });
    if (!row) throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found' });
    const updated = await this.prisma.scoped.notification.update({ where: { id }, data: { readAt: row.readAt ?? new Date() } });
    return this.toRow(updated);
  }

  async markAllRead(tenant: TenantContext): Promise<{ updated: number }> {
    const result = await this.prisma.scoped.notification.updateMany({
      where: { organizationId: tenant.organizationId, recipientUserId: tenant.userId, readAt: null },
      data: { readAt: new Date() }
    });
    return { updated: result.count };
  }

  async remove(tenant: TenantContext, id: string): Promise<void> {
    const row = await this.prisma.scoped.notification.findFirst({
      where: { id, organizationId: tenant.organizationId, recipientUserId: tenant.userId },
      select: { id: true }
    });
    if (!row) throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found' });
    await this.prisma.scoped.notification.delete({ where: { id } });
  }

  /**
   * Writes one row per recipient and returns them, so the caller can push each one over the
   * socket. A member never gets a notification for something they did themselves.
   */
  async create(tenant: TenantContext, input: CreateNotificationInput): Promise<{ userId: string; row: NotificationRow }[]> {
    const recipients = [...new Set(input.recipientUserIds)].filter((userId) => userId !== tenant.userId);
    if (recipients.length === 0) return [];
    const expiresAt = new Date(Date.now() + RETENTION_DAYS * 24 * 60 * 60 * 1000);

    const created: { userId: string; row: NotificationRow }[] = [];
    for (const userId of recipients) {
      const row = await this.prisma.scoped.notification.create({
        data: {
          organizationId: tenant.organizationId,
          recipientUserId: userId,
          type: input.type,
          titleKey: input.titleKey,
          bodyParams: (input.bodyParams ?? {}) as Prisma.InputJsonValue,
          entityType: input.entityType ?? null,
          entityId: input.entityId ?? null,
          expiresAt
        }
      });
      created.push({ userId, row: this.toRow(row) });
    }
    return created;
  }

  private toRow(row: {
    id: string;
    type: string;
    titleKey: string;
    bodyParams: Prisma.JsonValue;
    entityType: string | null;
    entityId: string | null;
    readAt: Date | null;
    createdAt: Date;
  }): NotificationRow {
    return {
      id: row.id,
      type: row.type,
      titleKey: row.titleKey,
      bodyParams: (row.bodyParams ?? {}) as Record<string, unknown>,
      entityType: row.entityType,
      entityId: row.entityId,
      readAt: row.readAt,
      createdAt: row.createdAt
    };
  }
}
