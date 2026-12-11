import type { MailJob } from './mail.queue';
import { MailWorker } from './mail.worker';

/**
 * ISO-21 (docs/04-security.md): a queue task with no organization is refused before it runs.
 * The mail worker is the one background process that sends anything, so this is where the rule
 * has to hold.
 */
describe('MailWorker', () => {
  const acked: MailJob[] = [];
  const delivered: MailJob[] = [];

  const queue = {
    ack: async (job: MailJob) => {
      acked.push(job);
    },
    retryLater: async () => undefined,
    reserve: async () => null,
    promoteDue: async () => undefined,
    recover: async () => undefined
  };
  const mail = {
    deliver: async (job: MailJob) => {
      delivered.push(job);
      return { providerMessageId: 'provider-1' };
    }
  };
  const prisma = {
    // The database must not be touched at all: a job with no tenant cannot read a delivery row.
    withTenantTransaction: () => {
      throw new Error('the database must not be touched');
    }
  };
  const config = { get: () => 'log' };

  const worker = new MailWorker(queue as never, mail as never, prisma as never, config as never);
  const attempt = (job: MailJob): Promise<void> =>
    (worker as unknown as { attempt: (job: MailJob) => Promise<void> }).attempt(job);

  beforeEach(() => {
    acked.length = 0;
    delivered.length = 0;
  });

  it('drops a job with no organization instead of sending it', async () => {
    await attempt({ deliveryId: 'delivery-1', organizationId: '', to: 'a@example.test', subject: 's', text: 't' });
    expect(delivered).toEqual([]);
    expect(acked.map((job) => job.deliveryId)).toEqual(['delivery-1']);
  });
});
