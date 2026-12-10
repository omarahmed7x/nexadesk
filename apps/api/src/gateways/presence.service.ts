import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../database/redis.service';

/**
 * Presence across every API instance. A member is online while at least one socket of theirs
 * is open on any instance, so the count lives in Redis instead of this process's memory.
 */
@Injectable()
export class PresenceService {
  private readonly logger = new Logger(PresenceService.name);

  /** A socket that vanishes without closing (crashed instance) expires instead of staying online forever. */
  private readonly ttlSeconds = 60 * 60 * 12;

  constructor(private readonly redis: RedisService) {}

  /**
   * Presence is a convenience, never a reason to fail a request or crash a process: if Redis
   * is unreachable the count is reported as unknown instead of throwing.
   */
  private async safely<T>(what: string, run: () => Promise<T>, fallback: T): Promise<T> {
    try {
      await this.redis.ensureConnected();
      return await run();
    } catch (caught) {
      this.logger.warn(`presence ${what} failed: ${(caught as Error).message}`);
      return fallback;
    }
  }

  private organizationKey(organizationId: string): string {
    return `nexadesk:presence:org:${organizationId}`;
  }

  private userKey(organizationId: string, userId: string): string {
    return `nexadesk:presence:user:${organizationId}:${userId}`;
  }

  /** Records one more socket for this member and returns how many they now have open. */
  async markOnline(organizationId: string, userId: string, socketId: string): Promise<number> {
    return this.safely(
      'markOnline',
      async () => {
        const client = this.redis.connection;
        const userKey = this.userKey(organizationId, userId);
        await client.sadd(userKey, socketId);
        await client.expire(userKey, this.ttlSeconds);
        const connections = await client.scard(userKey);
        if (connections === 1) {
          await client.sadd(this.organizationKey(organizationId), userId);
          await client.expire(this.organizationKey(organizationId), this.ttlSeconds);
        }
        return connections;
      },
      0
    );
  }

  /** Drops one socket for this member and returns how many they still have open. */
  async markOffline(organizationId: string, userId: string, socketId: string): Promise<number> {
    return this.safely(
      'markOffline',
      async () => {
        const client = this.redis.connection;
        const userKey = this.userKey(organizationId, userId);
        await client.srem(userKey, socketId);
        const connections = await client.scard(userKey);
        if (connections <= 0) await client.srem(this.organizationKey(organizationId), userId);
        return Math.max(0, connections);
      },
      0
    );
  }

  /** Refreshes the expiry while the socket is alive, so a long session does not look offline. */
  async touch(organizationId: string, userId: string): Promise<void> {
    await this.safely(
      'touch',
      async () => {
        const client = this.redis.connection;
        await client.expire(this.userKey(organizationId, userId), this.ttlSeconds);
        await client.expire(this.organizationKey(organizationId), this.ttlSeconds);
      },
      undefined
    );
  }

  async online(organizationId: string): Promise<string[]> {
    return this.safely('online', () => this.redis.connection.smembers(this.organizationKey(organizationId)), []);
  }
}
