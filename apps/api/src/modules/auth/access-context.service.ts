import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PLATFORM_PERMISSIONS } from '@nexadesk/shared';
import { PrismaService } from '../../database/prisma.service';
import type { PlatformContext } from '../../database/platform-context';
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

    if (payload.scope === 'platform') {
      // A platform session never opens a tenant route, whatever it carries (ISO-16).
      throw new ForbiddenException({
        code: 'PLATFORM_SESSION_ON_TEAM_ROUTE',
        message: 'This session can only use the platform routes'
      });
    }

    if (payload.scope === 'portal') return this.resolvePortal(payload);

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

    // The departments this member belongs to and the ones they manage. The ticket scope needs
    // them on every request, and a member moved between departments must see the change at once,
    // so they are read here rather than cached.
    const departments = await this.prisma.withTenantTransaction(
      { organizationId: membership.organizationId, userId: payload.sub },
      async (tx) => {
        const [links, managed] = await Promise.all([
          tx.membershipDepartment.findMany({ where: { membershipId: membership.id }, select: { departmentId: true } }),
          tx.department.findMany({
            where: { managerMembershipId: membership.id, deletedAt: null },
            select: { id: true }
          })
        ]);
        return {
          departmentIds: links.map((link) => link.departmentId),
          managedDepartmentIds: managed.map((department) => department.id)
        };
      }
    );

    return {
      organizationId: membership.organizationId,
      sessionIdleMinutes: membership.organization.sessionIdleMinutes ?? null,
      userId: payload.sub,
      membershipId: membership.id,
      sessionId: payload.sid,
      roleKey: membership.role.key,
      permissions: new Set(grants.map((grant) => grant.permission.key)),
      departmentIds: departments.departmentIds,
      managedDepartmentIds: departments.managedDepartmentIds
    };
  }

  /**
   * A platform (super admin) session: no organization, and the six platform permissions come
   * from `users.is_platform_admin` because no tenant role may hold a `platform.*` key
   * (docs/05 §2.13, ADM-07). The flag is re-read on every request, so revoking it is immediate.
   */
  async resolvePlatform(token: string): Promise<PlatformContext> {
    let payload;
    try {
      payload = await this.tokens.verifyAccessToken(token);
    } catch {
      throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Session is not valid' });
    }
    if (payload.scope !== 'platform') {
      throw new ForbiddenException({ code: 'NOT_A_PLATFORM_SESSION', message: 'This session is not a platform session' });
    }
    if (!(await this.sessions.isActive(payload.sid, payload.sub))) {
      throw new UnauthorizedException({ code: 'SESSION_REVOKED', message: 'Session has ended' });
    }

    const user = await this.prisma.unscoped.user.findFirst({ where: { id: payload.sub, deletedAt: null } });
    if (!user || !user.isPlatformAdmin) {
      throw new ForbiddenException({ code: 'PLATFORM_ACCESS_REVOKED', message: 'This account is not a platform administrator' });
    }
    if (user.status !== 'active') {
      throw new ForbiddenException({ code: 'USER_INACTIVE', message: 'This account is not active' });
    }

    return {
      userId: user.id,
      sessionId: payload.sid,
      permissions: new Set<string>(PLATFORM_PERMISSIONS)
    };
  }

  /**
   * A customer's portal session. There is no membership: the account is linked to a row in
   * `customers`, its permissions come from the organization's portal_customer role, and the
   * context carries the customer so every query is narrowed to that one customer by the
   * database policies as well as by application filters.
   */
  private async resolvePortal(payload: { sub: string; org: string; sid: string; cus?: string }): Promise<TenantContext> {
    if (!payload.cus) {
      throw new ForbiddenException({ code: 'PORTAL_SCOPE_INVALID', message: 'This session is not a portal session' });
    }

    const rows = await this.prisma.unscoped.$queryRaw<
      Array<{ id: string; organizationId: string; userId: string | null; status: string; fullName: string }>
    >`
      SELECT id,
             organization_id AS "organizationId",
             user_id AS "userId",
             status::text AS status,
             full_name AS "fullName"
      FROM portal_customer_by_user(${payload.sub}::uuid)
    `;
    const customer = rows[0];
    if (!customer || customer.id !== payload.cus || customer.userId !== payload.sub) {
      throw new ForbiddenException({ code: 'PORTAL_ACCOUNT_REVOKED', message: 'This portal account is no longer linked to a customer' });
    }
    if (customer.organizationId !== payload.org) {
      throw new ForbiddenException({ code: 'ORGANIZATION_MISMATCH', message: 'Wrong organization for this session' });
    }
    if (customer.status !== 'active') {
      throw new ForbiddenException({ code: 'PORTAL_ACCOUNT_INACTIVE', message: 'This customer account is not active' });
    }

    const organization = await this.prisma.unscoped.organization.findUnique({ where: { id: customer.organizationId } });
    if (!organization || organization.status !== 'active') {
      throw new ForbiddenException({ code: 'ORGANIZATION_INACTIVE', message: 'This organization is not active' });
    }

    const grants = await this.prisma.withTenantTransaction(
      { organizationId: customer.organizationId, userId: payload.sub, customerId: customer.id },
      async (tx) => {
        const role = await tx.role.findFirst({ where: { organizationId: customer.organizationId, key: 'portal_customer' } });
        if (!role) return [];
        return tx.rolePermission.findMany({ where: { roleId: role.id }, include: { permission: true } });
      }
    );

    return {
      organizationId: customer.organizationId,
      customerId: customer.id,
      userId: payload.sub,
      membershipId: '',
      sessionId: payload.sid,
      roleKey: 'portal_customer',
      permissions: new Set(grants.map((grant) => grant.permission.key))
    };
  }
}
