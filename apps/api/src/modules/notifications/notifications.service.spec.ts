import { NotFoundException } from '@nestjs/common';
import { NotificationsService } from './notifications.service';

/**
 * TST-06: the notification rules, without a database.
 *
 * Two rules matter and both are easy to get wrong in a way no screen would reveal: a member is
 * never notified about something they did themselves, and a member can only read or change their
 * own rows inside their own organization.
 */
const tenant = { organizationId: 'org-1', userId: 'user-1', permissions: new Set<string>() } as never;

function build() {
  const notification = {
    findMany: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
    findFirst: jest.fn(),
    create: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({ id: 'n-1', readAt: null, createdAt: new Date(), ...data })
    ),
    update: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 2 }),
    delete: jest.fn()
  };
  const prisma = { scoped: { notification } };
  return { service: new NotificationsService(prisma as never), notification };
}

describe('NotificationsService', () => {
  it('never notifies the member who caused the event', async () => {
    const { service, notification } = build();

    const created = await service.create(tenant, {
      recipientUserIds: ['user-1'],
      type: 'ticket_assigned',
      titleKey: 'notifications.ticketAssigned'
    });

    expect(created).toEqual([]);
    expect(notification.create).not.toHaveBeenCalled();
  });

  it('writes one row per distinct recipient, skipping the actor', async () => {
    const { service, notification } = build();

    const created = await service.create(tenant, {
      recipientUserIds: ['user-1', 'user-2', 'user-2', 'user-3'],
      type: 'conversation_message',
      titleKey: 'notifications.newMessage'
    });

    expect(created.map((row) => row.userId)).toEqual(['user-2', 'user-3']);
    expect(notification.create).toHaveBeenCalledTimes(2);
  });

  it('sets an expiry so old notifications do not accumulate forever', async () => {
    const { service, notification } = build();

    await service.create(tenant, { recipientUserIds: ['user-2'], type: 'system', titleKey: 'notifications.system' });

    const data = notification.create.mock.calls[0][0].data as { expiresAt: Date };
    expect(data.expiresAt.getTime()).toBeGreaterThan(Date.now() + 80 * 24 * 60 * 60 * 1000);
  });

  it('scopes the list to the recipient and the organization', async () => {
    const { service, notification } = build();

    await service.list(tenant, { limit: 20 });

    const where = notification.findMany.mock.calls[0][0].where as Record<string, unknown>;
    expect(where).toMatchObject({ organizationId: 'org-1', recipientUserId: 'user-1' });
    expect(notification.findMany.mock.calls[0][0].take).toBe(20);
  });

  it('filters to unread only when asked', async () => {
    const { service, notification } = build();

    await service.list(tenant, { limit: 5, unreadOnly: true });

    expect((notification.findMany.mock.calls[0][0].where as Record<string, unknown>).readAt).toBeNull();
  });

  it('refuses to mark a notification that belongs to somebody else', async () => {
    const { service, notification } = build();
    notification.findFirst.mockResolvedValue(null);

    await expect(service.markRead(tenant, 'n-elsewhere')).rejects.toBeInstanceOf(NotFoundException);
    expect(notification.update).not.toHaveBeenCalled();
  });

  it('marks every unread row of the recipient, and only theirs', async () => {
    const { service, notification } = build();

    const result = await service.markAllRead(tenant);

    expect(result).toEqual({ updated: 2 });
    expect(notification.updateMany.mock.calls[0][0].where).toMatchObject({
      organizationId: 'org-1',
      recipientUserId: 'user-1',
      readAt: null
    });
  });

  it('refuses to delete a notification that belongs to somebody else', async () => {
    const { service, notification } = build();
    notification.findFirst.mockResolvedValue(null);

    await expect(service.remove(tenant, 'n-elsewhere')).rejects.toBeInstanceOf(NotFoundException);
    expect(notification.delete).not.toHaveBeenCalled();
  });
});
