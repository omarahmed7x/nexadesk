import { ResendWebhookService } from './resend-webhook.service';

const prismaWith = (delivery: { id: string; organizationId?: string | null } | null) => {
  const update = jest.fn().mockResolvedValue({});
  return {
    update,
    service: new ResendWebhookService({
      unscoped: { $queryRaw: jest.fn().mockResolvedValue(delivery ? [{ ...delivery, organizationId: delivery.organizationId ?? 'org-1' }] : []) },
      withTenantTransaction: jest.fn((_context: unknown, run: (tx: unknown) => Promise<unknown>) =>
        run({ emailDelivery: { update } })
      )
    } as never)
  };
};

describe('ResendWebhookService', () => {
  it('marks a delivery as delivered with its time', async () => {
    const { service, update } = prismaWith({ id: 'delivery-1' });
    const result = await service.apply({ type: 'email.delivered', data: { email_id: 'abc' } });
    expect(result.updated).toBe(true);
    expect(update).toHaveBeenCalledWith({ where: { id: 'delivery-1' }, data: { status: 'delivered', deliveredAt: expect.any(Date) } });
  });

  it('marks a bounce separately from a send failure', async () => {
    const { service, update } = prismaWith({ id: 'delivery-1' });
    await service.apply({ type: 'email.bounced', data: { email_id: 'abc' } });
    expect(update).toHaveBeenCalledWith({ where: { id: 'delivery-1' }, data: { status: 'bounced', bouncedAt: expect.any(Date) } });
  });

  it('ignores a message it never recorded, and says so', async () => {
    const { service, update } = prismaWith(null);
    const result = await service.apply({ type: 'email.delivered', data: { email_id: 'not-ours' } });
    expect(result.updated).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });

  it('acknowledges an event it does not act on without touching the row', async () => {
    const { service, update } = prismaWith({ id: 'delivery-1' });
    const result = await service.apply({ type: 'email.opened', data: { email_id: 'abc' } });
    expect(result.updated).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });
});
