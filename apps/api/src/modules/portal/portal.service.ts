import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';
import { PasswordService } from '../auth/password.service';
import { TokenService } from '../auth/token.service';
import { ConfigService } from '@nestjs/config';
import { MailService } from '../mail/mail.service';
import { absoluteLink } from '../mail/mail.provider';
import { SessionService } from '../auth/session.service';

const RESET_TTL_MS = 60 * 60 * 1000;
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface PortalInviteResult {
  customerId: string;
  email: string;
  userId: string;
  expiresAt: Date;
  /** False when the customer already had an account and the invite only issues a fresh link. */
  created: boolean;
  /** True when the message went to the queue for a real provider, false when nothing was sent. */
  mailQueued: boolean;
}

/**
 * Portal accounts (D-10): a real user account linked to the customer row, invited from the
 * customer screen. The link is single-use and only its hash is stored; delivery goes through
 * MailService, which refuses the log driver in production.
 */
@Injectable()
export class PortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly passwords: PasswordService,
    private readonly mail: MailService,
    private readonly sessions: SessionService,
    private readonly config: ConfigService
  ) {}

  async invite(tenant: TenantContext, customerId: string): Promise<PortalInviteResult> {
    const customer = await this.prisma.scoped.customer.findFirst({
      where: { id: customerId, organizationId: tenant.organizationId, deletedAt: null }
    });
    if (!customer) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' });
    if (!customer.email) {
      throw new BadRequestException({
        code: 'CUSTOMER_EMAIL_REQUIRED',
        message: 'Add an email address to this customer before inviting them to the portal'
      });
    }

    const email = customer.email.toLowerCase();
    const existing = await this.prisma.unscoped.user.findUnique({ where: { email } });
    const created = !existing;
    // A placeholder hash keeps the account unusable until the invite is accepted.
    const user =
      existing ??
      (await this.prisma.unscoped.user.create({
        data: {
          id: randomUUID(),
          email,
          fullName: customer.fullName,
          passwordHash: await this.passwords.hash(randomUUID()),
          status: 'invited'
        }
      }));

    if (customer.userId !== user.id) {
      await this.prisma.scoped.customer.update({ where: { id: customer.id }, data: { userId: user.id } });
    }

    const { token, hash } = this.tokens.createOpaqueToken();
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
    await this.prisma.scoped.customerAccountToken.create({
      data: {
        organizationId: tenant.organizationId,
        customerId: customer.id,
        userId: user.id,
        tokenHash: hash,
        purpose: 'invite',
        expiresAt
      }
    });

    const mail = await this.mail.send({
      to: email,
      subject: 'NexaDesk portal invitation',
      text: `Open ${absoluteLink(this.config.get<string>('APP_URL') ?? '', `/portal/accept?token=${token}`)} to set your password. The link can be used once and expires in 7 days.`,
      template: 'portal_invite',
      dedupeKey: `portal-invite:${customer.id}:${expiresAt.getTime()}`,
      organizationId: tenant.organizationId
    });

    return { customerId: customer.id, email, userId: user.id, expiresAt, created, mailQueued: mail?.queued ?? false };
  }

  /** What the team's customer screen shows about the portal account. */
  async status(tenant: TenantContext, customerId: string) {
    const customer = await this.prisma.scoped.customer.findFirst({
      where: { id: customerId, organizationId: tenant.organizationId, deletedAt: null }
    });
    if (!customer) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' });

    const user = customer.userId ? await this.prisma.unscoped.user.findUnique({ where: { id: customer.userId } }) : null;
    const token = await this.prisma.scoped.customerAccountToken.findFirst({
      where: { customerId, usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' }
    });

    // An account that already works wins: a stray unused link must not make an active customer
    // look unaccepted. Otherwise a live invite outranks the account state, so a fresh invite to a
    // suspended account reads as invited rather than as the earlier revoke.
    const status = user?.status === 'active' ? ('active' as const) : token ? ('invited' as const) : user ? user.status : ('none' as const);

    return {
      linked: Boolean(user),
      email: customer.email,
      status,
      lastLoginAt: user?.lastLoginAt ?? null,
      invitePendingUntil: token?.expiresAt ?? null
    };
  }

  /**
   * Starts a portal password reset (docs/07-api.md, portal section).
   *
   * The answer is the same whether or not the address belongs to a portal account, so the
   * endpoint cannot be used to find out who has one. Only a customer-linked account gets a
   * token, and every earlier unused reset link is retired in the same breath.
   */
  async requestPasswordReset(input: { email: string }): Promise<{ requested: true }> {
    const email = input.email.trim().toLowerCase();
    const user = await this.prisma.unscoped.user.findUnique({ where: { email } });
    if (!user || user.deletedAt || user.status === 'suspended') return { requested: true };

    const rows = await this.prisma.unscoped.$queryRaw<Array<{ id: string; organizationId: string }>>`
      SELECT id, organization_id AS "organizationId" FROM portal_customer_by_user(${user.id}::uuid)
    `;
    const customer = rows[0];
    // A team member's address has no portal account, so there is nothing to reset here.
    if (!customer) return { requested: true };

    const tenant = { organizationId: customer.organizationId, userId: user.id };
    await this.prisma.withTenantTransaction(tenant, (tx) =>
      tx.customerAccountToken.updateMany({
        where: { userId: user.id, purpose: 'password_reset', usedAt: null },
        data: { usedAt: new Date() }
      })
    );

    const { token, hash } = this.tokens.createOpaqueToken();
    const expiresAt = new Date(Date.now() + RESET_TTL_MS);
    const record = await this.prisma.withTenantTransaction(tenant, (tx) =>
      tx.customerAccountToken.create({
        data: {
          organizationId: customer.organizationId,
          customerId: customer.id,
          userId: user.id,
          tokenHash: hash,
          purpose: 'password_reset',
          expiresAt
        }
      })
    );

    await this.mail.send({
      to: email,
      subject: 'NexaDesk portal password reset',
      text: `Open ${absoluteLink(this.config.get<string>('APP_URL') ?? '', `/portal/reset?token=${token}`)} to choose a new password. The link is single use and expires in one hour.`,
      template: 'portal_password_reset',
      dedupeKey: `portal-reset:${record.id}`,
      organizationId: customer.organizationId
    });

    return { requested: true };
  }

  /**
   * Finishes a portal password reset. The old sessions go with it: a password change that leaves
   * a stolen session alive has not changed anything for the person who lost the password.
   */
  async confirmPasswordReset(input: { token: string; password: string }): Promise<{ email: string }> {
    const hash = this.tokens.hash(input.token);
    const rows = await this.prisma.unscoped.$queryRaw<
      Array<{ id: string; organizationId: string; customerId: string; userId: string; purpose: string; expiresAt: Date; usedAt: Date | null }>
    >`
      SELECT id,
             organization_id AS "organizationId",
             customer_id AS "customerId",
             user_id AS "userId",
             purpose::text AS purpose,
             expires_at AS "expiresAt",
             used_at AS "usedAt"
      FROM portal_account_token_by_hash(${hash})
    `;
    const row = rows[0];
    if (!row || row.purpose !== 'password_reset') {
      throw new BadRequestException({ code: 'PORTAL_RESET_INVALID', message: 'This link is not valid' });
    }
    if (row.usedAt) throw new BadRequestException({ code: 'PORTAL_RESET_USED', message: 'This link has already been used' });
    if (row.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException({ code: 'PORTAL_RESET_EXPIRED', message: 'This link has expired' });
    }

    const passwordHash = await this.passwords.hash(input.password);
    const user = await this.prisma.unscoped.user.update({
      where: { id: row.userId },
      data: { passwordHash, status: 'active' }
    });
    await this.prisma.withTenantTransaction({ organizationId: row.organizationId, userId: row.userId }, (tx) =>
      tx.customerAccountToken.updateMany({
        where: { userId: row.userId, purpose: 'password_reset', usedAt: null },
        data: { usedAt: new Date() }
      })
    );
    await this.sessions.revokeAllForUser(row.userId, 'portal_password_reset');
    return { email: user.email };
  }

  /**
   * Ends the customer's access without deleting anything: the account is suspended, every
   * session is revoked, and the customer row is unlinked so a new invite starts clean.
   */
  async revoke(tenant: TenantContext, customerId: string): Promise<{ linked: false }> {
    const customer = await this.prisma.scoped.customer.findFirst({
      where: { id: customerId, organizationId: tenant.organizationId, deletedAt: null }
    });
    if (!customer) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' });
    if (!customer.userId) return { linked: false };

    const userId = customer.userId;
    await this.prisma.scoped.customerAccountToken.updateMany({
      where: { customerId, usedAt: null },
      data: { usedAt: new Date() }
    });
    await this.prisma.scoped.customer.update({ where: { id: customerId }, data: { userId: null } });
    // Suspending the user is what actually stops the portal: the session resolver refuses an
    // account whose customer link is gone, and this makes the account unusable even if a token
    // is still in flight.
    await this.prisma.unscoped.user.update({ where: { id: userId }, data: { status: 'suspended' } });
    await this.sessions.revokeAllForUser(userId, 'portal_access_revoked');
    return { linked: false };
  }

  /** Sets the password from a valid, unused, unexpired invite link. */
  async accept(input: { token: string; password: string }): Promise<{ email: string }> {
    const hash = this.tokens.hash(input.token);
    // The lookup runs before any session exists, so it goes through the narrow function that
    // reads one row by hash and nothing else.
    const rows = await this.prisma.unscoped.$queryRaw<
      Array<{
        id: string;
        organizationId: string;
        customerId: string;
        userId: string;
        expiresAt: Date;
        usedAt: Date | null;
      }>
    >`
      SELECT id,
             organization_id AS "organizationId",
             customer_id AS "customerId",
             user_id AS "userId",
             expires_at AS "expiresAt",
             used_at AS "usedAt"
      FROM portal_account_token_by_hash(${hash})
    `;
    const row = rows[0];
    if (!row) throw new BadRequestException({ code: 'PORTAL_TOKEN_INVALID', message: 'This link is not valid' });
    if (row.usedAt) throw new BadRequestException({ code: 'PORTAL_TOKEN_USED', message: 'This link has already been used' });
    if (row.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException({ code: 'PORTAL_TOKEN_EXPIRED', message: 'This link has expired' });
    }

    const passwordHash = await this.passwords.hash(input.password);
    const user = await this.prisma.unscoped.user.update({
      where: { id: row.userId },
      data: { passwordHash, status: 'active', emailVerifiedAt: new Date() }
    });
    // Accepting happens before a session exists, but the row-level policy still needs the
    // organization, and the token row carries it: the write runs in that one tenant's context.
    await this.prisma.withTenantTransaction({ organizationId: row.organizationId, userId: row.userId }, async (tx) => {
      // Every other unused link for this customer is retired at the same moment: the first link to
      // be used is the one that sets the password, and an older link must not stay live beside it.
      await tx.customerAccountToken.updateMany({
        where: { customerId: row.customerId, usedAt: null },
        data: { usedAt: new Date() }
      });
    });

    return { email: user.email };
  }
}
