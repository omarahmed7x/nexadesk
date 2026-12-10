import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

export interface ResendEvent {
  type: string;
  data?: { email_id?: string; to?: string[] };
}

/**
 * Turns a Resend webhook event into a state on the delivery row (docs/13-email-delivery.md §9).
 *
 * The row is found by the provider's message id, and the update runs unscoped: a webhook has no
 * session and no tenant, and the provider id is unique across organizations. Nothing from the
 * payload is stored except the state and the time - no recipient, no body.
 */
@Injectable()
export class ResendWebhookService {
  private readonly logger = new Logger('ResendWebhook');

  constructor(private readonly prisma: PrismaService) {}

  async apply(event: ResendEvent): Promise<{ updated: boolean }> {
    const providerMessageId = event.data?.email_id;
    if (!providerMessageId) return { updated: false };

    // The lookup goes through the narrow function because this request has no tenant context and
    // the table is under RLS. It returns the row's id and its organization, nothing else.
    const rows = await this.prisma.unscoped.$queryRaw<Array<{ id: string; organizationId: string | null }>>`
      SELECT id, organization_id AS "organizationId" FROM email_delivery_by_provider_id(${providerMessageId})
    `;
    const delivery = rows[0];
    if (!delivery || !delivery.organizationId) {
      // Not ours, or a message we never recorded. Acknowledge and move on.
      this.logger.warn(`webhook for an unknown message id (${event.type})`);
      return { updated: false };
    }

    const now = new Date();
    const asTenant = (data: Record<string, unknown>): Promise<unknown> =>
      this.prisma.withTenantTransaction({ organizationId: delivery.organizationId as string, userId: '' }, (tx) =>
        tx.emailDelivery.update({ where: { id: delivery.id }, data })
      );
    switch (event.type) {
      case 'email.delivered':
        await asTenant({ status: 'delivered', deliveredAt: now });
        return { updated: true };
      case 'email.bounced':
        await asTenant({ status: 'bounced', bouncedAt: now });
        return { updated: true };
      case 'email.complained':
        await asTenant({ status: 'complained' });
        return { updated: true };
      default:
        // opened/clicked/delivery_delayed and anything new: acknowledged, nothing to change.
        return { updated: false };
    }
  }
}
