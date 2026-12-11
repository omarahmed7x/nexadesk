import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { getTenantContext } from '../../database/tenant-context';
import { redactUrl } from '../../common/logging/redact-url';
import { LogMailProvider } from './log.provider';
import { ResendMailProvider } from './resend.provider';
import { MailMessage, MailProvider, MailProviderResult } from './mail.provider';
import { MailJob, MailQueue } from './mail.queue';

export type { MailMessage } from './mail.provider';

/** A message handed to the service, plus what the delivery log needs to identify it. */
export interface OutgoingMail extends MailMessage {
  /** The organization the message belongs to, when it belongs to one. */
  organizationId?: string | null;
  /** Short name for the kind of message: portal_invite, org_invitation, verify_email, password_reset. */
  template: string;
  /** Stable key so a retry or a recovered job cannot send the same message twice. */
  dedupeKey: string;
}

export interface MailEnqueueResult {
  deliveryId: string;
  /** True when the message went to the queue for a real provider, false when nothing was sent. */
  queued: boolean;
  driver: string;
}

/**
 * The one door the rest of the API uses to send mail (docs/13-email-delivery.md).
 *
 * It records a delivery row, then either hands the message to the queue (a real provider) or
 * sends it inline (the log driver, which is instant and local). The body travels in the job and
 * is never written to the delivery row, because every body carries a single-use link.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger('Mail');

  private async senderIdentity(): Promise<{ from?: string; replyTo?: string | null }> {
    if (this.senderCache && Date.now() - this.senderCache.at < 60_000) {
      return { from: this.senderCache.from, replyTo: this.senderCache.replyTo };
    }
    try {
      const row = await this.prisma.unscoped.platformSettings.findFirst({
        where: { singleton: true },
        select: { mailSettings: true }
      });
      const settings = (row?.mailSettings ?? {}) as { fromName?: string; fromEmail?: string; replyTo?: string | null };
      if (!settings.fromEmail) return {};
      const identity = {
        from: settings.fromName ? `${settings.fromName} <${settings.fromEmail}>` : settings.fromEmail,
        replyTo: settings.replyTo ?? null,
        at: Date.now()
      };
      this.senderCache = identity;
      return { from: identity.from, replyTo: identity.replyTo };
    } catch {
      // A settings read that fails must never stop a message: the environment values still work.
      return {};
    }
  }
  private readonly provider: MailProvider;
  private readonly driver: string;

  /** The platform's sender identity, read from the settings row at most once a minute. */
  private senderCache: { from: string; replyTo: string | null; at: number } | null = null;

  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly queue: MailQueue
  ) {
    this.driver = config.get<string>('MAIL_DRIVER') ?? 'log';
    this.provider = this.driver === 'resend' ? new ResendMailProvider(config) : new LogMailProvider();
  }

  get providerName(): string {
    return this.provider.name;
  }

  /** Scrubs a provider error before it is stored, so a URL in a message never lands in the database. */
  redact(value: string): string {
    return redactUrl(value) ?? value;
  }

  async send(mail: OutgoingMail): Promise<MailEnqueueResult> {
    // The log driver sends inline and there is nothing to queue, so the row is written once, in
    // its final state, after the send. Every other driver records the row first and queues.
    if (this.driver === 'log') {
      const result = await this.deliver({ deliveryId: '', organizationId: mail.organizationId ?? '', to: mail.to, subject: mail.subject, text: mail.text });
      const created = await this.record(mail, { status: 'sent', providerMessageId: result.providerMessageId, attempts: 1 });
      return { deliveryId: created?.id ?? '', queued: false, driver: this.driver };
    }

    const delivery = await this.record(mail, { status: 'queued' });
    if (!delivery) {
      // No owning organization: nothing to record, so send it now rather than queue a job the
      // worker would drop. Only reachable for an account that belongs to no organization.
      this.logger.warn(`sending "${mail.template}" with no delivery row: the account has no organization`);
      await this.deliver({ deliveryId: '', organizationId: '', to: mail.to, subject: mail.subject, text: mail.text });
      return { deliveryId: '', queued: false, driver: this.driver };
    }
    await this.queue.enqueue({
      deliveryId: delivery.id,
      organizationId: mail.organizationId as string,
      to: mail.to,
      subject: mail.subject,
      text: mail.text
    });
    return { deliveryId: delivery.id, queued: true, driver: this.driver };
  }


  /** Used by the worker: the actual send, with no bookkeeping. */
  async deliver(job: MailJob): Promise<MailProviderResult> {
    // The sender identity travels with the send, so a settings change takes effect on the next
    // message instead of on the next deploy.
    const identity = await this.senderIdentity();
    return this.provider.send({ to: job.to, subject: job.subject, text: job.text, ...identity });
  }

  private async record(
    mail: OutgoingMail,
    state: { status: 'queued' | 'sent'; providerMessageId?: string | null; attempts?: number }
  ): Promise<{ id: string } | null> {
    if (!mail.organizationId) return null;
    const organizationId = mail.organizationId;
    const data = {
      toEmail: mail.to,
      subject: mail.subject,
      template: mail.template,
      dedupeKey: mail.dedupeKey,
      status: state.status,
      provider: this.provider.name,
      providerMessageId: state.providerMessageId ?? null,
      attempts: state.attempts ?? 0,
      sentAt: state.status === 'sent' ? new Date() : null
    };
    // The row is written inside its tenant's scope, so the policy applies to it like any other.
    // Inside a request the tenant is already set (and may be mid-transaction); outside one the
    // transaction sets it before the insert.
    const current = getTenantContext();
    const created =
      current?.organizationId === organizationId
        ? await this.prisma.scoped.emailDelivery.upsert({
            where: { dedupeKey: mail.dedupeKey },
            create: { ...data, organizationId },
            update: {}
          })
        : await this.prisma.withTenantTransaction({ organizationId, userId: current?.userId ?? '' }, (tx) =>
            tx.emailDelivery.upsert({ where: { dedupeKey: mail.dedupeKey }, create: { ...data, organizationId }, update: {} })
          );
    return { id: created.id };
  }


}
