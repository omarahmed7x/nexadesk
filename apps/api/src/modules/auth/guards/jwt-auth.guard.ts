import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedRequest } from '../../../common/decorators/current-user.decorator';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';
import { PrismaService } from '../../../database/prisma.service';
import type { TenantContext } from '../../../database/tenant-context';
import { SessionService } from '../session.service';
import { TokenService } from '../token.service';

export const ACCESS_COOKIE = 'nexadesk_at';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly prisma: PrismaService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass()
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = this.extractToken(request);
    if (!token) throw new UnauthorizedException({ code: 'AUTH_REQUIRED', message: 'Sign in to continue' });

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

    const headerOrg = request.headers['x-organization-id'];
    if (typeof headerOrg === 'string' && headerOrg && headerOrg !== membership.organizationId) {
      // A token for one organization can never be pointed at another by a header.
      throw new ForbiddenException({ code: 'ORGANIZATION_MISMATCH', message: 'Wrong organization for this session' });
    }

    const grants = await this.prisma.unscoped.rolePermission.findMany({
      where: { roleId: membership.roleId },
      include: { permission: true }
    });

    const tenant: TenantContext = {
      organizationId: membership.organizationId,
      userId: payload.sub,
      membershipId: membership.id,
      sessionId: payload.sid,
      roleKey: membership.role.key,
      permissions: new Set(grants.map((grant) => grant.permission.key)),
      requestId: request.requestId
    };

    request.tenant = tenant;
    await this.sessions.touch(payload.sid, payload.sub);
    return true;
  }

  private extractToken(request: AuthenticatedRequest): string | undefined {
    const header = request.headers.authorization;
    if (typeof header === 'string' && header.toLowerCase().startsWith('bearer ')) {
      return header.slice(7).trim();
    }
    const cookies = (request as unknown as { cookies?: Record<string, string> }).cookies;
    return cookies?.[ACCESS_COOKIE];
  }
}
