import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

/** A message on its way out. It carries the rendered body, so it lives in Redis only. */
export interface MailJob {
  deliveryId: string;
  /** The tenant the delivery row belongs to: the worker needs it to read the row under RLS. */
  organizationId: string;
  to: string;
  subject: string;
  text: string;
  /** How many times this job was reserved before its delivery row was visible. */
  tries?: number;
  /** The exact payload this job was reserved from, so it can be removed from the working list. */
  raw?: string;
}

/** The payload as it travels through Redis: without the bookkeeping field used to find it again. */
function payload(job: MailJob): string {
  const { raw, ...rest } = job;
  void raw;
  return JSON.stringify(rest);
}

const QUEUE = 'mail:queue';
const WORKING = 'mail:working';
const DELAYED = 'mail:delayed';

/**
 * A small reliable queue on the Redis the API already runs (docs/13-email-delivery.md §2).
 *
 * reserve() moves a job to a working list before handing it out, so a crash mid-send leaves the
 * job recoverable instead of lost: `recover()` puts anything left in the working list back on the
 * queue at startup. Delivery is at-least-once, and the delivery row's dedupe key is what stops a
 * recovered job from being sent twice.
 *
 * Retries go through a sorted set scored by the time they are due, so backoff does not hold a
 * connection open and a restart does not lose the schedule.
 */
@Injectable()
export class MailQueue implements OnModuleDestroy {
  private readonly logger = new Logger('MailQueue');
  private readonly redis: Redis;

  constructor(config: ConfigService) {
    this.redis = new Redis(config.get<string>('REDIS_URL') ?? 'redis://127.0.0.1:6379', {
      maxRetriesPerRequest: null,
      lazyConnect: false
    });
  }

  async enqueue(job: MailJob): Promise<void> {
    await this.redis.lpush(QUEUE, JSON.stringify(job));
  }

  /** Moves a job to the working list and returns it, or null when the queue is empty. */
  async reserve(timeoutSeconds = 1): Promise<MailJob | null> {
    const raw = await this.redis.brpoplpush(QUEUE, WORKING, timeoutSeconds);
    if (!raw) return null;
    return { ...(JSON.parse(raw) as MailJob), raw };
  }

  /** Removes a finished job from the working list. */
  async ack(job: MailJob): Promise<void> {
    await this.redis.lrem(WORKING, 0, job.raw ?? payload(job));
  }

  /** Schedules the same job for another attempt at a later time. */
  async retryLater(job: MailJob, dueAt: Date): Promise<void> {
    await this.redis.lrem(WORKING, 0, job.raw ?? payload(job));
    await this.redis.zadd(DELAYED, dueAt.getTime(), payload(job));
  }

  /** Moves every job whose retry time has come back onto the queue. */
  async promoteDue(now = new Date()): Promise<number> {
    const due = await this.redis.zrangebyscore(DELAYED, 0, now.getTime());
    for (const raw of due) {
      await this.redis.zrem(DELAYED, raw);
      await this.redis.lpush(QUEUE, raw);
    }
    return due.length;
  }

  /** Startup recovery: a job in the working list means a process died while sending it. */
  async recover(): Promise<number> {
    const stuck = await this.redis.lrange(WORKING, 0, -1);
    for (const raw of stuck) {
      await this.redis.lrem(WORKING, 0, raw);
      await this.redis.lpush(QUEUE, raw);
    }
    if (stuck.length > 0) this.logger.warn(`recovered ${stuck.length} mail job(s) left by a previous run`);
    return stuck.length;
  }

  /** Test and shutdown helper: closes the connection so Jest can exit. */
  async quit(): Promise<void> {
    try {
      await this.redis.quit();
    } catch {
      // Already closed.
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.quit();
  }
}
