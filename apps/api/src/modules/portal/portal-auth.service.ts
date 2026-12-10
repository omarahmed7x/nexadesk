import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';
import { PasswordService } from '../auth/password.service';
import { SessionService, type SessionRequestMeta } from '../auth/session.service';
import { TokenService } from '../auth/token.service';

export interface PortalSession {
  accessToken: string;
  refreshToken: string;
  customer: { id: string; fullName: string; email: string | null };
  organization: { id: string; name: string; slug: string };
}

/**
 * Sign-in for a customer's portal account (D-10).
 *
 * The account is a real user linked to a customer row, so the password, the lockout counters and
 * the session table are the same ones the team uses. The only difference is what the access token
 * carries: a portal scope and the customer, instead of a membership and a role.
 */
@Injectable()
export class PortalAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly tokens: TokenService
  ) {}

  async login(input: { email: string; password: string }, meta: SessionRequestMeta): Promise<PortalSession> {
    const email = input.email.trim().toLowerCase();
    const user = await this.prisma.unscoped.user.findUnique({ where: { email } });

    // One message for both cases: an unknown address and a wrong password look the same.
    const invalid = new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Email or password is not correct' });
    if (!user || user.deletedAt) throw invalid;
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      throw new ForbiddenException({ code: 'ACCOUNT_LOCKED', message: 'Too many attempts. Try again later' });
    }
    const matches = await this.passwords.verify(input.password, user.passwordHash);
    if (!matches) {
      const failedLoginCount = user.failedLoginCount + 1;
      await this.prisma.unscoped.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount,
          ...(failedLoginCount >= 10 ? { lockedUntil: new Date(Date.now() + 15 * 60 * 1000) } : {})
        }
      });
      throw invalid;
    }

    const rows = await this.prisma.unscoped.$queryRaw<
      Array<{ id: string; organizationId: string; fullName: string; email: string | null; status: string }>
    >`
      SELECT id,
             organization_id AS "organizationId",
             full_name AS "fullName",
             email,
             status::text AS status
      FROM portal_customer_by_user(${user.id}::uuid)
    `;
    const customer = rows[0];
    if (!customer) {
      throw new ForbiddenException({ code: 'PORTAL_ACCOUNT_MISSING', message: 'This account is not a portal account' });
    }
    if (customer.status !== 'active') {
      throw new ForbiddenException({ code: 'PORTAL_ACCOUNT_INACTIVE', message: 'This customer account is not active' });
    }
    const organization = await this.prisma.unscoped.organization.findUnique({ where: { id: customer.organizationId } });
    if (!organization || organization.status !== 'active') {
      throw new ForbiddenException({ code: 'ORGANIZATION_INACTIVE', message: 'This organization is not active' });
    }

    await this.prisma.unscoped.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lastLoginAt: new Date() }
    });

    const session = await this.sessions.create(user.id, customer.organizationId, meta);
    const accessToken = await this.tokens.signAccessToken({
      sub: user.id,
      org: customer.organizationId,
      mem: '',
      role: 'portal_customer',
      sid: session.sessionId,
      scope: 'portal',
      cus: customer.id
    });

    return {
      accessToken,
      refreshToken: session.refreshToken,
      customer: { id: customer.id, fullName: customer.fullName, email: customer.email },
      organization: { id: organization.id, name: organization.name, slug: organization.slug }
    };
  }

  /** What the portal shell shows in the header, and the permissions it may render. */
  async me(tenant: TenantContext) {
    const customer = await this.prisma.scoped.customer.findFirst({
      where: { id: tenant.customerId, organizationId: tenant.organizationId }
    });
    const organization = await this.prisma.unscoped.organization.findUnique({ where: { id: tenant.organizationId } });
    return {
      customer: customer
        ? { id: customer.id, fullName: customer.fullName, email: customer.email, phone: customer.phone, companyName: customer.companyName }
        : null,
      organization: organization ? { id: organization.id, name: organization.name, slug: organization.slug } : null,
      permissions: [...tenant.permissions].sort()
    };
  }

  async logout(tenant: TenantContext): Promise<void> {
    await this.sessions.revoke(tenant.sessionId, tenant.userId, 'portal_logout');
  }
}
