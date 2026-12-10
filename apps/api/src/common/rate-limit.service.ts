import { HttpException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { RedisService } from '../database/redis.service';

export interface RateLimitRule {
  /** How many requests the window allows. */
  limit: number;
  /** Window length in seconds. */
  windowSeconds: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * A counter per bucket and key, kept in Redis so every API instance shares it.
 *
 * The public password-reset endpoints are unauthenticated and send mail, so without a counter
 * they are a free mail relay. Two buckets guard them: one per address (so one mailbox cannot be
 * flooded) and one per client address (so one machine cannot walk a list of mailboxes).
 */
@Injectable()
export class RateLimitService {
  private readonly logger = new Logger(RateLimitService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService
  ) {}

  /** Never log or store the raw address: the counter key is a hash of it. */
  static hashKey(value: string): string {
    return createHash('sha256').update(value.trim().toLowerCase()).digest('hex').slice(0, 32);
  }

  private rule(name: string, fallback: RateLimitRule): RateLimitRule {
    const limit = Number(this.config.get<string>(`RATE_LIMIT_${name}_MAX`) ?? fallback.limit);
    const windowSeconds = Number(this.config.get<string>(`RATE_LIMIT_${name}_WINDOW_SECONDS`) ?? fallback.windowSeconds);
    return {
      limit: Number.isFinite(limit) && limit > 0 ? limit : fallback.limit,
      windowSeconds: Number.isFinite(windowSeconds) && windowSeconds > 0 ? windowSeconds : fallback.windowSeconds
    };
  }

  async consume(bucket: string, key: string, fallback: RateLimitRule): Promise<RateLimitDecision> {
    const rule = this.rule(bucket, fallback);
    const redisKey = `ratelimit:${bucket}:${key}`;
    try {
      await this.redis.ensureConnected();
      const count = await this.redis.connection.incr(redisKey);
      if (count === 1) await this.redis.connection.expire(redisKey, rule.windowSeconds);
      if (count > rule.limit) {
        const ttl = await this.redis.connection.ttl(redisKey);
        return { allowed: false, retryAfterSeconds: ttl > 0 ? ttl : rule.windowSeconds };
      }
      return { allowed: true, retryAfterSeconds: 0 };
    } catch (caught) {
      // A limiter that cannot reach Redis must not take the endpoint down with it, but the gap
      // has to be visible in the log rather than silent.
      this.logger.warn(`rate limit unavailable for ${bucket}: ${(caught as Error).message}`);
      return { allowed: true, retryAfterSeconds: 0 };
    }
  }

  /** Throws the 429 the client sees, with the retry hint and a code the web can read. */
  enforce(decision: RateLimitDecision, code: string): void {
    if (decision.allowed) return;
    throw new HttpException(
      { code, message: `Too many attempts. Try again in ${decision.retryAfterSeconds} seconds.` },
      429
    );
  }
}
