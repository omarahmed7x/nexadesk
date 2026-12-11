import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

/** What one finished pass did. Stored so the next run, or an operator, can see it. */
export interface SweepRunRecord {
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  organizations: number;
  checked: number;
  breached: number;
  truncated: boolean;
  resumedFrom: string | null;
  nextCursor: string | null;
  failure: string | null;
  /** The plan-usage check that runs in the same pass (docs/06 §3.2); absent on older records. */
  usageOrganizations?: number;
  usageNotices?: number;
}

export interface SweepStatus {
  lastRun: SweepRunRecord | null;
  /** The organization the next pass starts after, so a capped pass continues instead of repeating. */
  cursor: string | null;
  /** Where the plan-usage check resumes, kept apart from the SLA cursor. */
  usageCursor: string | null;
  lockHeld: boolean;
  lockTtlMs: number | null;
  redisReachable: boolean;
}

const LOCK_KEY = 'sla:sweep:lock';
const RUN_KEY = 'sla:sweep:last-run';
const CURSOR_KEY = 'sla:sweep:cursor';
const USAGE_CURSOR_KEY = 'usage:notices:cursor';

/** Release only the lock this pass took: a pass that overran its lease must not delete the next one's. */
const RELEASE_LOCK = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;

/**
 * The lock and the run record the sweep needs to behave like a scheduled job rather than a
 * timer (docs/06 §2.6).
 *
 * Several API instances run the same interval, so exactly one of them may sweep at a time:
 * the lock is a `SET NX PX` with a token, and the release is a compare-and-delete so a slow
 * pass cannot free a lock that has already expired and been taken by another instance.
 *
 * The run record and the cursor live in the same Redis. They are bookkeeping, not billing:
 * if Redis is unreachable the sweep still runs, because a missed breach is worse than two
 * passes over the same tickets (the sweep is idempotent), and the status endpoint says so.
 */
@Injectable()
export class SweepCoordinator implements OnModuleDestroy {
  private readonly logger = new Logger(SweepCoordinator.name);
  private redis?: Redis;
  private warned = false;

  constructor(private readonly config: ConfigService) {}

  private client(): Redis {
    if (!this.redis) {
      this.redis = new Redis(this.config.get<string>('REDIS_URL') ?? 'redis://127.0.0.1:6379', {
        // Commands wait for the connection instead of failing on the first call after boot;
        // a dead Redis still fails fast because of the command timeout.
        maxRetriesPerRequest: 2,
        commandTimeout: 2_000,
        connectTimeout: 2_000,
        lazyConnect: false
      });
      this.redis.on('error', (error: Error) => {
        if (this.warned) return;
        this.warned = true;
        this.logger.error(`Redis unavailable for the sweep lock: ${error.message}`);
      });
      this.redis.on('ready', () => {
        this.warned = false;
      });
    }
    return this.redis;
  }

  /**
   * Takes the sweep lock. Returns the token to release with, or null when another instance
   * holds it. `degraded` is true when Redis could not be asked at all.
   */
  async acquire(ttlMs: number): Promise<{ token: string; degraded: boolean } | null> {
    const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    try {
      const result = await this.client().set(LOCK_KEY, token, 'PX', ttlMs, 'NX');
      return result === 'OK' ? { token, degraded: false } : null;
    } catch (caught) {
      this.logger.warn(`Sweeping without the distributed lock: ${(caught as Error).message}`);
      return { token, degraded: true };
    }
  }

  async release(token: string): Promise<void> {
    try {
      await this.client().eval(RELEASE_LOCK, 1, LOCK_KEY, token);
    } catch (caught) {
      this.logger.warn(`Could not release the sweep lock, it expires on its own: ${(caught as Error).message}`);
    }
  }

  async record(record: SweepRunRecord): Promise<void> {
    try {
      await this.client().set(RUN_KEY, JSON.stringify(record));
    } catch (caught) {
      this.logger.warn(`Could not store the sweep run record: ${(caught as Error).message}`);
    }
  }

  async cursor(): Promise<string | null> {
    try {
      return await this.client().get(CURSOR_KEY);
    } catch {
      return null;
    }
  }

  async setCursor(organizationId: string | null): Promise<void> {
    try {
      if (organizationId) await this.client().set(CURSOR_KEY, organizationId);
      else await this.client().del(CURSOR_KEY);
    } catch (caught) {
      this.logger.warn(`Could not store the sweep cursor: ${(caught as Error).message}`);
    }
  }

  async usageCursor(): Promise<string | null> {
    try {
      return await this.client().get(USAGE_CURSOR_KEY);
    } catch {
      return null;
    }
  }

  async setUsageCursor(organizationId: string | null): Promise<void> {
    try {
      if (organizationId) await this.client().set(USAGE_CURSOR_KEY, organizationId);
      else await this.client().del(USAGE_CURSOR_KEY);
    } catch (caught) {
      this.logger.warn(`Could not store the usage cursor: ${(caught as Error).message}`);
    }
  }

  async status(): Promise<SweepStatus> {
    try {
      const redis = this.client();
      const [raw, cursor, usageCursor, ttl] = await Promise.all([
        redis.get(RUN_KEY),
        redis.get(CURSOR_KEY),
        redis.get(USAGE_CURSOR_KEY),
        redis.pttl(LOCK_KEY)
      ]);
      return {
        lastRun: raw ? (JSON.parse(raw) as SweepRunRecord) : null,
        cursor,
        usageCursor,
        lockHeld: typeof ttl === 'number' && ttl > 0,
        lockTtlMs: typeof ttl === 'number' && ttl > 0 ? ttl : null,
        redisReachable: true
      };
    } catch {
      return { lastRun: null, cursor: null, usageCursor: null, lockHeld: false, lockTtlMs: null, redisReachable: false };
    }
  }

  onModuleDestroy(): void {
    this.redis?.disconnect();
    this.redis = undefined;
  }
}
