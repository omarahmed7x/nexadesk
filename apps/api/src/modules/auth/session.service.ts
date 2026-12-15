import { Injectable } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { TokenService } from './token.service';

export interface SessionRequestMeta {
  ip?: string;
  userAgent?: string;
}

export interface IssuedSession {
  sessionId: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService
  ) {}

  private get db(): PrismaClient {
    // Sessions are read before a tenant is known (refresh), so this path uses the raw
    // client and always filters by the exact token hash it was given.
    return this.prisma.unscoped;
  }

  private refreshTtlMs(): number {
    const value = process.env.REFRESH_TOKEN_TTL ?? '7d';
    const match = /^(\d+)([dhms])$/.exec(value);
    if (!match) return 7 * 24 * 60 * 60 * 1000;
    const amount = Number(match[1]);
    const unit = match[2];
    const factor = unit === 'd' ? 86400000 : unit === 'h' ? 3600000 : unit === 'm' ? 60000 : 1000;
    return amount * factor;
  }

  async create(
    userId: string,
    organizationId: string | null,
    meta: SessionRequestMeta,
    familyId?: string
  ): Promise<IssuedSession> {
    const { token, hash } = this.tokens.createOpaqueToken();
    const expiresAt = new Date(Date.now() + this.refreshTtlMs());
    const data = {
      userId,
      organizationId,
      refreshTokenHash: hash,
      familyId: familyId ?? crypto.randomUUID(),
      ip: meta.ip ?? null,
      userAgent: meta.userAgent?.slice(0, 400) ?? null,
      expiresAt
    };
    // A platform session has no organization. The session policy accepts the row because it
    // belongs to the user (user_id = app.user_id), which is the same rule the refresh path uses.
    const session = organizationId
      ? await this.prisma.withTenantTransaction({ organizationId, userId }, (tx) => tx.userSession.create({ data }))
      : await this.prisma.withUserScope(userId, (tx) => tx.userSession.create({ data }));
    return { sessionId: session.id, refreshToken: token, refreshExpiresAt: expiresAt };
  }

  /**
   * The refresh token is the only credential available before a tenant is known, so the
   * lookup goes through the single SECURITY DEFINER function that exists for it.
   */
  async findByRefreshToken(refreshToken: string) {
    const rows = await this.db.$queryRaw<Array<Record<string, unknown>>>`
      SELECT * FROM auth_session_by_hash(${this.tokens.hash(refreshToken)})
    `;
    const row = rows[0];
    if (!row) return null;
    return {
      id: String(row.id),
      userId: String(row.user_id),
      organizationId: row.organization_id ? String(row.organization_id) : null,
      familyId: String(row.family_id),
      expiresAt: new Date(row.expires_at as string),
      revokedAt: row.revoked_at ? new Date(row.revoked_at as string) : null
    };
  }

  async rotate(refreshToken: string, meta: SessionRequestMeta): Promise<{ session: IssuedSession; userId: string; organizationId: string; familyId: string } | null> {
    const existing = await this.findByRefreshToken(refreshToken);
    if (!existing) return null;

    if (existing.revokedAt) {
      // Reuse of a rotated token: the whole family is compromised, kill it.
      await this.revokeFamily(existing.userId, existing.familyId, 'refresh_token_reuse');
      return null;
    }
    if (existing.expiresAt.getTime() <= Date.now()) return null;

    const now = new Date();
    await this.prisma.withUserScope(existing.userId, (tx) =>
      tx.userSession.update({ where: { id: existing.id }, data: { revokedAt: now, revokedReason: 'rotated' } })
    );
    const session = await this.create(existing.userId, existing.organizationId ?? '', meta, existing.familyId);
    return {
      session,
      userId: existing.userId,
      organizationId: existing.organizationId ?? '',
      familyId: existing.familyId
    };
  }

  async revoke(sessionId: string, userId: string, reason: string): Promise<void> {
    await this.prisma.withUserScope(userId, (tx) =>
      tx.userSession.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: reason } })
    );
  }

  async revokeFamily(userId: string, familyId: string, reason: string): Promise<void> {
    await this.prisma.withUserScope(userId, (tx) =>
      tx.userSession.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: reason } })
    );
  }

  async revokeAllForUser(userId: string, reason: string): Promise<void> {
    await this.prisma.withUserScope(userId, (tx) =>
      tx.userSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: reason } })
    );
  }

  async listActive(userId: string) {
    return this.prisma.withUserScope(userId, (tx) =>
      tx.userSession.findMany({
        where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, organizationId: true, ip: true, userAgent: true, createdAt: true, lastUsedAt: true, expiresAt: true }
      })
    );
  }

  async isActive(sessionId: string, userId: string): Promise<boolean> {
    const session = await this.prisma.withUserScope(userId, (tx) =>
      tx.userSession.findUnique({ where: { id: sessionId } })
    );
    return Boolean(session && !session.revokedAt && session.expiresAt.getTime() > Date.now());
  }

  /**
   * True when the session has been idle longer than the organization allows. The check reads the
   * row the guard already holds by id, so a configured policy costs one narrow query per request
   * and an organization without one costs nothing.
   */
  async idleExpired(sessionId: string, userId: string, idleMinutes: number): Promise<boolean> {
    const rows = await this.prisma.withUserScope(userId, (tx) =>
      tx.userSession.findFirst({ where: { id: sessionId }, select: { lastUsedAt: true, createdAt: true } })
    );
    if (!rows) return false;
    const last = (rows.lastUsedAt ?? rows.createdAt).getTime();
    return Date.now() - last > idleMinutes * 60_000;
  }

  async touch(sessionId: string, userId: string): Promise<void> {
    await this.prisma
      .withUserScope(userId, (tx) => tx.userSession.update({ where: { id: sessionId }, data: { lastUsedAt: new Date() } }))
      .catch(() => undefined);
  }
}
