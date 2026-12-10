import { Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequireAuth } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { NotificationsService, type NotificationRow } from './notifications.service';

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  unreadOnly: z.coerce.boolean().optional()
});
const idSchema = z.object({ id: z.string().uuid() });

@ApiTags('notifications')
// A member's own notifications need a session but no specific permission: the rows are
// scoped to the recipient, so there is nothing here another member could reach.
@RequireAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(listQuerySchema)) query: { limit: number; unreadOnly?: boolean }
  ): Promise<{ items: NotificationRow[]; unreadCount: number }> {
    return this.notifications.list(tenant, query);
  }

  @Get('unread-count')
  unreadCount(@CurrentTenant() tenant: TenantContext): Promise<{ unreadCount: number }> {
    return this.notifications.unreadCount(tenant);
  }

  @Patch(':id/read')
  markRead(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<NotificationRow> {
    return this.notifications.markRead(tenant, params.id);
  }

  @Post('read-all')
  @HttpCode(200)
  markAllRead(@CurrentTenant() tenant: TenantContext): Promise<{ updated: number }> {
    return this.notifications.markAllRead(tenant);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<void> {
    await this.notifications.remove(tenant, params.id);
  }
}
