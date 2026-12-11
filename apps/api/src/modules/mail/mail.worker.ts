import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { MailQueue, MailJob } from './mail.queue';
import { MailSendError } from './mail.provider';
import { MailService } from './mail.service';

/** Backoff between attempts, in milliseconds: 1m, 5m, 15m, 1h, 6h (docs/13-email-delivery.md §2). */
export const RETRY_DELAYS_MS = [60_000, 300_000, 900_000, 3_600_000, 21_600_000];
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length;

/**
 * The process that actually sends. It runs inside the API unless MAIL_WORKER_ENABLED=false, in
 * which case a separate process can run it without changing anything else.
 *
 * Each attempt is written to the delivery row before and after the send, so the database always
 * says what happened even if this process dies mid-flight.
 */
@Injectable()
export class MailWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('MailWorker');
  private running = false;
  private stopped = false;
  private loop: Promise<void> | null = null;

  constructor(
    private readonly queue: MailQueue,
    private readonly mail: MailService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const enabled = this.config.get<string>('MAIL_WORKER_ENABLED') ?? 'true';
    if (enabled === 'false') {
      this.logger.log('mail worker disabled in this process');
      return;
    }
    // The log driver sends inline, so there is nothing for a worker to do.
    if ((this.config.get<string>('MAIL_DRIVER') ?? 'log') === 'log') return;

    await this.queue.recover();
    this.running = true;
    this.loop = this.drain();
  }

  private async drain(): Promise<void> {
    while (this.running) {
      try {
        await this.queue.promoteDue();
        const job = await this.queue.reserve(1);
        if (job) await this.attempt(job);
      } catch (caught) {
        // Never let a loop error kill the process; log and keep going.
        this.logger.error(`mail worker loop error: ${(caught as Error).message}`);
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }

  private async attempt(job: MailJob): Promise<void> {
    // ISO-21: a job with no tenant never runs. The queue type says organizationId is required, but
    // a hand-written or malformed payload must not reach a send, and must not touch the database
    // looking for a delivery row it could never see.
    if (!job.organizationId) {
      await this.queue.ack(job);
      this.logger.error(`mail job ${job.deliveryId} has no organization; dropped without sending`);
      return;
    }
    // The worker runs with no request behind it, so it sets the tenant itself: the delivery table
    // is under row-level security like every other tenant table, and an unscoped read sees nothing.
    const asTenant = <T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
      this.prisma.withTenantTransaction({ organizationId: job.organizationId, userId: '' }, run);
    const delivery = await asTenant((tx) => tx.emailDelivery.findUnique({ where: { id: job.deliveryId } }));
    if (!delivery) {
      // The job is enqueued inside the request's transaction, so a fast worker can reach it a
      // moment before the row it describes is committed. Wait for it instead of dropping it;
      // after a few tries the row really is missing and the job goes.
      const tries = (job.tries ?? 0) + 1;
      if (tries <= 5) {
        await this.queue.retryLater({ ...job, tries }, new Date(Date.now() + 2000));
        return;
      }
      await this.queue.ack(job);
      this.logger.error(`mail job ${job.deliveryId} has no delivery row after ${tries} tries; dropped`);
      return;
    }
    if (delivery.status === 'sent' || delivery.status === 'abandoned') {
      // At-least-once delivery: a recovered job for a message already sent must not go twice.
      await this.queue.ack(job);
      return;
    }

    const attempts = delivery.attempts + 1;
    await asTenant((tx) =>
      tx.emailDelivery.update({ where: { id: delivery.id }, data: { status: 'sending', attempts, nextAttemptAt: null } })
    );

    try {
      const result = await this.mail.deliver(job);
      await asTenant((tx) =>
        tx.emailDelivery.update({
          where: { id: delivery.id },
          data: {
            status: 'sent',
            provider: this.mail.providerName,
            providerMessageId: result.providerMessageId,
            sentAt: new Date(),
            lastError: null
          }
        })
      );
      await this.queue.ack(job);
    } catch (caught) {
      const error = caught instanceof MailSendError ? caught : new MailSendError((caught as Error).message, false);
      const retryable = error.retryable && attempts < MAX_ATTEMPTS;
      const delay = RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)] ?? 60_000;
      const redacted = this.mail.redact(error.message);

      if (retryable) {
        await asTenant((tx) =>
          tx.emailDelivery.update({
            where: { id: delivery.id },
            data: { status: 'queued', lastError: redacted, nextAttemptAt: new Date(Date.now() + delay) }
          })
        );
        await this.queue.retryLater(job, new Date(Date.now() + delay));
        this.logger.warn(`mail attempt ${attempts} failed, retrying in ${Math.round(delay / 1000)}s`);
        return;
      }

      await asTenant((tx) =>
        tx.emailDelivery.update({ where: { id: delivery.id }, data: { status: 'failed', lastError: redacted, failedAt: new Date() } })
      );
      await this.queue.ack(job);
      this.logger.error(`mail delivery ${delivery.id} failed for good after ${attempts} attempt(s)`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    this.running = false;
    if (this.loop) await this.loop.catch(() => undefined);
    void this.stopped;
  }
}
