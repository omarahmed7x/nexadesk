import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';
import { SessionService } from './session.service';
import { TokenService } from './token.service';

/**
 * Turns an access token into the tenant context a request runs under: the session must
 * still be alive, the membership must still be active, and the organization must still be
 * open for business. The HTTP guard and the realtime gateway both go through here, so a
 * socket cannot be authenticated by a weaker rule than a request.
 */
@Injectable()
export class AccessContextService {
  constructor(
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly prisma: PrismaService
  ) {}

  async resolve(token: string): Promise<TenantContext> {
    let payload;
    try {
      payload = await this.tokens.verifyAccessToken(token);
    } catch {
      throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Session is not valid' });
    }

    // The token alone is not enough: the session must still be alive, so a revoked
    // session stops working before the access token expires.
    if (!(await this.sessions.isActive(payload.sid, payload.sub))) {
      throw new UnauthorizedException({ code: 'SESSION_REVOKED', message: 'Session has ended' });
    }

    // Read under the user's own scope: the policies allow a user to see their own
    // membership and the role they hold, and nothing else.
    const membership = await this.prisma.withUserScope(payload.sub, (tx) =>
      tx.membership.findFirst({
        where: { id: payload.mem, userId: payload.sub, organizationId: payload.org, deletedAt: null },
        include: { role: true, organization: true }
      })
    );

    if (!membership) {
      throw new ForbiddenException({ code: 'MEMBERSHIP_REVOKED', message: 'You no longer belong to this organization' });
    }
    if (membership.status !== 'active') {
      throw new ForbiddenException({ code: 'MEMBERSHIP_INACTIVE', message: 'Your membership is not active' });
    }
    if (membership.organization.status !== 'active') {
      throw new ForbiddenException({ code: 'ORGANIZATION_INACTIVE', message: 'This organization is not active' });
    }

    const grants = await this.prisma.unscoped.rolePermission.findMany({
      where: { roleId: membership.roleId },
      include: { permission: true }
    });

    return {
      organizationId: membership.organizationId,
      userId: payload.sub,
      membershipId: membership.id,
      sessionId: payload.sid,
      roleKey: membership.role.key,
      permissions: new Set(grants.map((grant) => grant.permission.key))
    };
  }
}
