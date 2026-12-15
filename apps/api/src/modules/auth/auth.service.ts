import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { Membership, Organization, Role, User } from '@prisma/client';
/** The policy a new organization starts on: 4 working hours to answer, 24 to resolve. */
export const DEFAULT_FIRST_RESPONSE_MINUTES = 240;
export const DEFAULT_RESOLUTION_MINUTES = 1440;

import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';
import { ConfigService } from '@nestjs/config';
import { MailService } from '../mail/mail.service';
import { absoluteLink } from '../mail/mail.provider';
import { PasswordService } from './password.service';
import { SessionService, type SessionRequestMeta } from './session.service';
import { TokenService } from './token.service';
import type { LoginDto, RegisterDto } from './dto';

// The values behind PLATFORM_SECURITY_POLICY in the settings module: one policy for the platform,
// shown read-only on the organization security screen.
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const RESET_TTL_MS = 60 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60_000;
const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;

export interface RegisterResult {
  status: 'verification_required';
  email: string;
}

export interface AuthResult {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; fullName: string; emailVerified: boolean; locale: string | null };
  organization: { id: string; name: string; slug: string };
  membership: { id: string; roleKey: string };
  permissions: string[];
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly tokens: TokenService,
    private readonly mail: MailService,
    private readonly config: ConfigService
  ) {}

  /** Raw client: every call here happens before a tenant is known. */
  private get db() {
    return this.prisma.unscoped;
  }

  async register(dto: RegisterDto): Promise<RegisterResult> {
    const existingUser = await this.db.user.findUnique({ where: { email: dto.email } });
    if (existingUser) throw new BadRequestException({ code: 'EMAIL_IN_USE', message: 'That email is already registered' });

    const slug = dto.slug ?? (await this.uniqueSlug(dto.organizationName));
    const slugTaken = await this.db.organization.findUnique({ where: { slug } });
    if (slugTaken) throw new BadRequestException({ code: 'SLUG_TAKEN', message: 'That organization address is taken' });

    // Every organization starts with a copy of the system role templates. Without them an
    // owner would have nothing to invite anybody into.
    const templates = await this.db.role.findMany({
      where: { organizationId: null },
      include: { rolePermissions: true },
      orderBy: { key: 'asc' }
    });
    const ownerTemplate = templates.find((template) => template.key === 'owner');
    if (!ownerTemplate) throw new Error('The owner role template is missing; run the seed');

    const passwordHash = await this.passwords.hash(dto.password);

    // Ids are generated up front so the whole creation can run inside one transaction
    // that already carries the new organization in its session variables, which is what
    // the row-level security policies require for the tenant tables it writes.
    const organizationId = randomUUID();
    const userId = randomUUID();

    // Registration is the heaviest transaction in the product (organization, settings, SLA policy,
    // five role templates with their grants, the owner membership), so it asks for more than the
    // five-second default: a slow machine must not turn a sign-up into a 500.
    const { organization, user } = await this.prisma.withTenantTransaction(
      { organizationId, userId },
      async (tx) => {
      const organization = await tx.organization.create({ data: { id: organizationId, name: dto.organizationName, slug, status: 'active' } });
      // The default SLA policy every ticket counts against. Without it a ticket gets no deadlines
      // at all, so a brand new organization would silently have no SLA (docs/06 §2, SLA-T01).
      await tx.slaPolicy.create({
        data: {
          organizationId: organization.id,
          name: 'Default',
          priority: 'normal',
          firstResponseMinutes: DEFAULT_FIRST_RESPONSE_MINUTES,
          resolutionMinutes: DEFAULT_RESOLUTION_MINUTES,
          pauseOnPending: true,
          isDefault: true
        }
      });
      // A new account starts on the platform defaults (docs/03 platform_settings): the owner
      // asked for the language, otherwise the platform's default locale and theme apply.
      const platformSettings = await this.prisma.unscoped.platformSettings.findFirst({
        where: { singleton: true },
        select: { defaultLocale: true, defaultTheme: true }
      });
      const user = await tx.user.create({
        data: {
          id: userId,
          email: dto.email,
          passwordHash,
          fullName: dto.fullName,
          locale: dto.locale ?? platformSettings?.defaultLocale ?? null,
          theme: platformSettings?.defaultTheme ?? null,
          status: 'active'
        }
      });
      await tx.organization.update({ where: { id: organization.id }, data: { ownerUserId: user.id } });

      const rolesByTemplateKey = new Map<string, { id: string; key: string }>();
      for (const template of templates) {
        const created = await tx.role.create({
          data: {
            organizationId: organization.id,
            key: template.key,
            name: template.name,
            description: template.description,
            // The portal role is a system role: it is never edited or handed out to team members.
            isSystem: template.key === 'portal_customer',
            isEditable: template.key !== 'owner' && template.key !== 'portal_customer'
          }
        });
        if (template.rolePermissions.length > 0) {
          await tx.rolePermission.createMany({
            data: template.rolePermissions.map((grant) => ({ roleId: created.id, permissionId: grant.permissionId }))
          });
        }
        rolesByTemplateKey.set(template.key, { id: created.id, key: created.key });
      }
      const ownerRole = rolesByTemplateKey.get(ownerTemplate.key);
      if (!ownerRole) throw new Error('The owner role was not created');
      const role = await tx.role.findUniqueOrThrow({ where: { id: ownerRole.id } });

      const membership = await tx.membership.create({
        data: {
          organizationId: organization.id,
          userId: user.id,
          roleId: role.id,
          status: 'active',
          joinedAt: new Date(),
          invitedByUserId: user.id
        }
      });
      return { organization, user, membership, role };
      }
      ,
      { timeoutMs: 20_000 }
    );

    await this.issueVerification(user);

    this.logger.log(`Organization ${organization.slug} registered with owner ${user.email}`);
    // No session is created here: the owner signs in after confirming the address.
    return { status: 'verification_required', email: user.email };
  }

  async login(dto: LoginDto, meta: SessionRequestMeta): Promise<AuthResult> {
    const user = await this.db.user.findUnique({ where: { email: dto.email } });

    if (!user || user.deletedAt) {
      // Equalize timing so a missing account and a wrong password look the same.
      await this.passwords.verify(dto.password, 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAA');
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect' });
    }
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      throw new UnauthorizedException({ code: 'ACCOUNT_LOCKED', message: 'Too many attempts. Try again later.' });
    }
    if (user.status === 'suspended' || user.status === 'deactivated') {
      throw new ForbiddenException({ code: 'ACCOUNT_DISABLED', message: 'This account is not active' });
    }

    const passwordOk = await this.passwords.verify(dto.password, user.passwordHash);
    if (!passwordOk) {
      const failed = user.failedLoginCount + 1;
      await this.db.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: failed,
          lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60000) : null
        }
      });
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect' });
    }

    if (!user.emailVerifiedAt) {
      // Nothing is issued. The account exists and the password was right, but an address
      // nobody confirmed cannot be the identity behind a session. The code is specific so
      // the screen can offer to send the link again.
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Confirm your email address before signing in',
        details: { email: user.email }
      });
    }

    // The memberships policy allows a user to read their own rows, and the roles policy
    // allows the role they hold, so sign-in works before an organization is chosen.
    const memberships = await this.prisma.withUserScope(user.id, (tx) =>
      tx.membership.findMany({
        where: { userId: user.id, status: 'active', deletedAt: null },
        include: { organization: true, role: true }
      })
    );
    const active = memberships.filter((entry) => entry.organization.status === 'active');
    if (active.length === 0) {
      throw new ForbiddenException({ code: 'NO_ACTIVE_MEMBERSHIP', message: 'This account has no active organization' });
    }

    const chosen = dto.organizationSlug
      ? active.find((entry) => entry.organization.slug === dto.organizationSlug)
      : active.length === 1
        ? active[0]
        : undefined;

    if (!chosen) {
      if (dto.organizationSlug) throw new ForbiddenException({ code: 'NO_MEMBERSHIP', message: 'No membership in that organization' });
      throw new BadRequestException({
        code: 'ORGANIZATION_REQUIRED',
        message: 'This account belongs to more than one organization',
        details: active.map((entry) => ({ slug: entry.organization.slug, name: entry.organization.name }))
      });
    }

    await this.db.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date(), failedLoginCount: 0, lockedUntil: null }
    });

    return this.issueTokens(user, chosen.organization, chosen, chosen.role, meta);
  }

  async refresh(refreshToken: string | undefined, meta: SessionRequestMeta): Promise<AuthResult> {
    if (!refreshToken) throw new UnauthorizedException({ code: 'NO_REFRESH_TOKEN', message: 'No refresh token' });

    const rotated = await this.sessions.rotate(refreshToken, meta);
    if (!rotated) throw new UnauthorizedException({ code: 'INVALID_REFRESH_TOKEN', message: 'Session expired, sign in again' });

    const membership = await this.prisma.withUserScope(rotated.userId, (tx) =>
      tx.membership.findFirst({
        where: { userId: rotated.userId, organizationId: rotated.organizationId, status: 'active', deletedAt: null },
        include: { organization: true, role: true }
      })
    );
    if (!membership) throw new UnauthorizedException({ code: 'NO_ACTIVE_MEMBERSHIP', message: 'Membership is no longer active' });

    const user = await this.db.user.findUniqueOrThrow({ where: { id: rotated.userId } });
    const permissions = await this.permissionKeysForRole(membership.roleId);

    return {
      accessToken: await this.tokens.signAccessToken({
        sub: user.id,
        org: membership.organizationId,
        mem: membership.id,
        role: membership.role.key,
        sid: rotated.session.sessionId
      }),
      refreshToken: rotated.session.refreshToken,
      user: this.publicUser(user),
      organization: { id: membership.organization.id, name: membership.organization.name, slug: membership.organization.slug },
      membership: { id: membership.id, roleKey: membership.role.key },
      permissions
    };
  }

  async logout(sessionId: string, userId: string): Promise<void> {
    await this.sessions.revoke(sessionId, userId, 'logout');
  }

  async me(tenant: TenantContext): Promise<AuthResult['user'] & { organization: { id: string; name: string; slug: string }; membership: { id: string; roleKey: string }; permissions: string[] }> {
    const user = await this.db.user.findUnique({ where: { id: tenant.userId } });
    if (!user) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found' });
    const organization = await this.db.organization.findUnique({ where: { id: tenant.organizationId } });
    if (!organization) throw new NotFoundException({ code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found' });

    return {
      ...this.publicUser(user),
      organization: { id: organization.id, name: organization.name, slug: organization.slug },
      membership: { id: tenant.membershipId, roleKey: tenant.roleKey },
      permissions: [...tenant.permissions]
    };
  }

  async listSessions(userId: string) {
    const sessions = await this.sessions.listActive(userId);
    return sessions.map((session) => ({
      id: session.id,
      organizationId: session.organizationId,
      ip: session.ip,
      userAgent: session.userAgent,
      createdAt: session.createdAt,
      lastUsedAt: session.lastUsedAt,
      expiresAt: session.expiresAt
    }));
  }

  async revokeSession(userId: string, sessionId: string): Promise<void> {
    const session = await this.db.userSession.findUnique({ where: { id: sessionId } });
    if (!session || session.userId !== userId) {
      throw new NotFoundException({ code: 'SESSION_NOT_FOUND', message: 'Session not found' });
    }
    await this.sessions.revoke(sessionId, userId, 'revoked_by_user');
  }

  async forgotPassword(email: string): Promise<void> {
    const user = await this.db.user.findUnique({ where: { email } });
    // The response is identical whether or not the account exists.
    if (!user || user.deletedAt) return;

    const { token, hash } = this.tokens.createOpaqueToken();
    const record = await this.db.passwordResetToken.create({
      data: { userId: user.id, tokenHash: hash, expiresAt: new Date(Date.now() + RESET_TTL_MS) }
    });
    await this.mail.send({
      to: user.email,
      subject: 'NexaDesk password reset',
      text: `Open ${absoluteLink(this.config.get<string>('APP_URL') ?? '', `/reset-password?token=${token}`)} to choose a new password. The link expires in one hour.`,
      template: 'password_reset',
      dedupeKey: `password-reset:${record.id}`,
      organizationId: await this.organizationIdFor(user.id)
    });
  }

  async resetPassword(token: string, password: string): Promise<void> {
    const record = await this.db.passwordResetToken.findUnique({ where: { tokenHash: this.tokens.hash(token) } });
    if (!record || record.usedAt || record.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException({ code: 'INVALID_RESET_TOKEN', message: 'This reset link is no longer valid' });
    }
    const passwordHash = await this.passwords.hash(password);
    await this.db.$transaction([
      this.db.user.update({ where: { id: record.userId }, data: { passwordHash, failedLoginCount: 0, lockedUntil: null } }),
      this.db.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } })
    ]);
    // A password change invalidates every existing session.
    await this.sessions.revokeAllForUser(record.userId, 'password_reset');
  }

  async verifyEmail(token: string): Promise<{ email: string }> {
    const record = await this.db.emailVerificationToken.findUnique({
      where: { tokenHash: this.tokens.hash(token) },
      include: { user: true }
    });
    if (!record || record.usedAt || record.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException({ code: 'INVALID_VERIFICATION_TOKEN', message: 'This verification link is no longer valid' });
    }

    const now = new Date();
    await this.db.$transaction([
      // The address is what is being confirmed here. Status is left alone on purpose:
      // confirming an address must never revive an account an admin suspended.
      this.db.user.update({
        where: { id: record.userId },
        data: { emailVerifiedAt: record.user.emailVerifiedAt ?? now }
      }),
      this.db.emailVerificationToken.updateMany({
        where: { userId: record.userId, usedAt: null },
        data: { usedAt: now }
      })
    ]);
    return { email: record.user.email };
  }

  /**
   * Anyone who cannot sign in yet may ask for the link again, so this takes the address
   * and not a session. It answers the same way whether the address exists, is already
   * confirmed, or was asked about a minute ago.
   */
  async resendVerification(email: string): Promise<void> {
    const user = await this.db.user.findUnique({ where: { email } });
    if (!user || user.deletedAt || user.emailVerifiedAt) return;

    const latest = await this.db.emailVerificationToken.findFirst({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' }
    });
    if (latest && Date.now() - latest.createdAt.getTime() < RESEND_COOLDOWN_MS) return;

    await this.issueVerification(user);
  }

  async permissionKeysForRole(roleId: string): Promise<string[]> {
    const grants = await this.db.rolePermission.findMany({
      where: { roleId },
      include: { permission: true }
    });
    return grants.map((grant) => grant.permission.key).sort();
  }

  private async issueTokens(
    user: User,
    organization: Organization,
    membership: Membership,
    role: Role,
    meta: SessionRequestMeta
  ): Promise<AuthResult> {
    const session = await this.sessions.create(user.id, organization.id, meta);
    const accessToken = await this.tokens.signAccessToken({
      sub: user.id,
      org: organization.id,
      mem: membership.id,
      role: role.key,
      sid: session.sessionId
    });

    return {
      accessToken,
      refreshToken: session.refreshToken,
      user: this.publicUser(user),
      organization: { id: organization.id, name: organization.name, slug: organization.slug },
      membership: { id: membership.id, roleKey: role.key },
      permissions: await this.permissionKeysForRole(role.id)
    };
  }

  private publicUser(user: User) {
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      emailVerified: Boolean(user.emailVerifiedAt),
      locale: user.locale
    };
  }

  /**
   * The organization a mail about this account belongs to, for the delivery row: a team member
   * through their membership, a portal customer through the customer row. Null when the account
   * belongs to no organization at all, which the delivery row records without a tenant.
   */
  private async organizationIdFor(userId: string): Promise<string | null> {
    const membership = await this.db.membership.findFirst({
      where: { userId, deletedAt: null },
      select: { organizationId: true }
    });
    if (membership) return membership.organizationId;
    const customer = await this.db.customer.findFirst({ where: { userId, deletedAt: null }, select: { organizationId: true } });
    return customer?.organizationId ?? null;
  }

  private async issueVerification(user: User): Promise<void> {
    const { token, hash } = this.tokens.createOpaqueToken();
    const now = new Date();
    // Only the newest link works: sending a new one retires every earlier unused link,
    // so a leaked older link cannot be used after the user asks for another.
    await this.db.emailVerificationToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: now }
    });
    const record = await this.db.emailVerificationToken.create({
      data: { userId: user.id, tokenHash: hash, expiresAt: new Date(now.getTime() + VERIFY_TTL_MS) }
    });
    await this.mail.send({
      to: user.email,
      subject: 'NexaDesk: confirm your email',
      text: `Open ${absoluteLink(this.config.get<string>('APP_URL') ?? '', `/verify-email?token=${token}`)} to confirm your address. The link is single use and expires in ${Math.round(
        VERIFY_TTL_MS / 3_600_000
      )} hours.`,
      template: 'verify_email',
      dedupeKey: `verify-email:${record.id}`,
      organizationId: await this.organizationIdFor(user.id)
    });
  }

  private async uniqueSlug(name: string): Promise<string> {
    const base =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 30) || 'org';
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
      const taken = await this.db.organization.findUnique({ where: { slug: candidate } });
      if (!taken) return candidate;
    }
    return `${base}-${Date.now().toString(36)}`;
  }
}
