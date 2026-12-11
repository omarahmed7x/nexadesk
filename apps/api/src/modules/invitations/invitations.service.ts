import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';
import { ConfigService } from '@nestjs/config';
import { MailService } from '../mail/mail.service';
import { absoluteLink } from '../mail/mail.provider';
import { PasswordService } from '../auth/password.service';
import { EntitlementsService } from '../billing/entitlements.service';
import { TokenService } from '../auth/token.service';

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly passwords: PasswordService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    private readonly entitlements: EntitlementsService
  ) {}

  async invite(tenant: TenantContext, input: { email: string; roleId: string }) {
    // Seats are the plan's user limit: members plus invitations nobody has accepted yet.
    await this.entitlements.assertWithin(tenant, 'users');
    const role = await this.prisma.scoped.role.findFirst({
      where: { id: input.roleId, organizationId: tenant.organizationId }
    });
    if (!role) throw new BadRequestException({ code: 'ROLE_NOT_FOUND', message: 'Role does not belong to this organization' });
    if (role.key === 'portal_customer') {
      throw new BadRequestException({
        code: 'ROLE_NOT_ASSIGNABLE',
        message: 'The portal customer role is for customer accounts; invite a customer from their screen instead'
      });
    }

    const existingMember = await this.prisma.scoped.membership.findFirst({
      where: { organizationId: tenant.organizationId, user: { email: input.email }, deletedAt: null }
    });
    if (existingMember) {
      throw new BadRequestException({ code: 'ALREADY_MEMBER', message: 'That address already belongs to this organization' });
    }

    const { token, hash } = this.tokens.createOpaqueToken();
    const invitation = await this.prisma.scoped.invitation.create({
      data: {
        organizationId: tenant.organizationId,
        email: input.email,
        roleId: input.roleId,
        tokenHash: hash,
        invitedByUserId: tenant.userId,
        expiresAt: new Date(Date.now() + INVITE_TTL_MS)
      }
    });

    await this.mail.send({
      to: input.email,
      subject: 'NexaDesk invitation',
      text: `You were invited to join an organization. Open ${absoluteLink(this.config.get<string>('APP_URL') ?? '', `/accept-invitation?token=${token}`)} to continue. The link expires in 7 days.`,
      template: 'org_invitation',
      dedupeKey: `org-invitation:${invitation.id}`,
      organizationId: tenant.organizationId
    });

    return { id: invitation.id, email: invitation.email, roleKey: role.key, expiresAt: invitation.expiresAt };
  }

  async list(tenant: TenantContext) {
    const invitations = await this.prisma.scoped.invitation.findMany({
      where: { organizationId: tenant.organizationId, status: 'pending' },
      include: { role: true },
      orderBy: { createdAt: 'desc' }
    });
    return invitations.map((invitation) => ({
      id: invitation.id,
      email: invitation.email,
      roleKey: invitation.role.key,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      createdAt: invitation.createdAt
    }));
  }

  async revoke(tenant: TenantContext, invitationId: string): Promise<void> {
    const invitation = await this.prisma.scoped.invitation.findFirst({
      where: { id: invitationId, organizationId: tenant.organizationId }
    });
    if (!invitation) throw new NotFoundException({ code: 'INVITATION_NOT_FOUND', message: 'Invitation not found' });
    await this.prisma.scoped.invitation.update({ where: { id: invitationId }, data: { status: 'revoked' } });
  }

  /**
   * Accepting an invitation only ever adds a membership in the inviting organization.
   * An account that already belongs to another organization keeps that membership
   * untouched (ISO-23).
   */
  async accept(input: { token: string; fullName?: string; password?: string }) {
    const hash = this.tokens.hash(input.token);
    // The invitation row is tenant data under RLS, and accepting happens before any
    // session exists, so the lookup goes through auth_invitation_by_hash().
    const rows = await this.prisma.unscoped.$queryRaw<
      Array<{
        id: string;
        organizationId: string;
        email: string;
        roleId: string;
        status: string;
        expiresAt: Date;
        invitedByUserId: string | null;
      }>
    >`
      SELECT id,
             organization_id AS "organizationId",
             email,
             role_id AS "roleId",
             status::text AS status,
             expires_at AS "expiresAt",
             invited_by_user_id AS "invitedByUserId"
      FROM auth_invitation_by_hash(${hash})
    `;
    const invitation = rows[0];
    const organization = invitation
      ? await this.prisma.unscoped.organization.findUnique({ where: { id: invitation.organizationId } })
      : null;

    if (
      !invitation ||
      !organization ||
      invitation.status !== 'pending' ||
      new Date(invitation.expiresAt).getTime() <= Date.now()
    ) {
      throw new BadRequestException({ code: 'INVALID_INVITATION', message: 'This invitation is no longer valid' });
    }

    const existingUser = await this.prisma.unscoped.user.findUnique({ where: { email: invitation.email } });
    if (!existingUser && (!input.fullName || !input.password)) {
      throw new BadRequestException({ code: 'PROFILE_REQUIRED', message: 'Full name and password are required' });
    }
    const passwordHash = input.password ? await this.passwords.hash(input.password) : null;

    const userId = existingUser?.id ?? randomUUID();
    await this.prisma.withTenantTransaction(
      { organizationId: invitation.organizationId, userId },
      async (tx) => {
        if (!existingUser) {
          await tx.user.create({
            data: {
              id: userId,
              email: invitation.email,
              passwordHash: passwordHash as string,
              fullName: input.fullName as string,
              status: 'active',
              // The invitation link was delivered to this address and only works once, so
              // accepting it already proves control of the mailbox. Asking for a second
              // confirmation would be a loop with no way out.
              emailVerifiedAt: new Date()
            }
          });
        }
        const already = await tx.membership.findFirst({ where: { organizationId: invitation.organizationId, userId } });
        if (!already) {
          await tx.membership.create({
            data: {
              organizationId: invitation.organizationId,
              userId,
              roleId: invitation.roleId,
              status: 'active',
              joinedAt: new Date(),
              invitedByUserId: invitation.invitedByUserId
            }
          });
        }
        await tx.invitation.update({ where: { id: invitation.id }, data: { status: 'accepted', acceptedAt: new Date() } });
      }
    );

    return { organizationSlug: organization.slug, email: invitation.email };
  }
}
