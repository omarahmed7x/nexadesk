import { ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PLATFORM_PERMISSIONS } from '@nexadesk/shared';
import type { TenantContext } from '../../database/tenant-context';
import { AuditService } from '../audit/audit.service';
import { PlatformAuditService } from './platform-audit.service';
import { PasswordService } from '../auth/password.service';
import { SessionService, type SessionRequestMeta } from '../auth/session.service';
import { TokenService } from '../auth/token.service';
import { PlatformPrismaService } from './platform-prisma.service';

export interface PlatformSessionResult {
  accessToken: string;
  user: { id: string; email: string; fullName: string };
  permissions: string[];
}

export interface OrganizationRow {
  id: string;
  name: string;
  slug: string;
  status: string;
  createdAt: Date;
  suspendedAt: Date | null;
  suspendedReason: string | null;
  counts: { members: number; customers: number; tickets: number };
  plan: string | null;
  subscriptionStatus: string | null;
}

export interface OrganizationDetail extends OrganizationRow {
  ownerName: string | null;
  ownerEmail: string | null;
  counts: { members: number; customers: number; tickets: number; openTickets: number; invoices: number };
  currentPeriodEnd: Date | null;
}

export interface PlanRow {
  id: string;
  key: string;
  name: string;
  description: string;
  monthlyPrice: string;
  annualPrice: string;
  currency: string;
  maxUsers: number;
  maxCustomers: number;
  maxTicketsPerMonth: number;
  storageLimitMb: number;
  isActive: boolean;
  sortOrder: number;
  features: Array<{ key: string; enabled: boolean; limit: number | null }>;
  subscriptionCount: number;
}

export interface PlanPatch {
  name?: string;
  description?: string;
  monthlyPrice?: number;
  annualPrice?: number;
  maxUsers?: number;
  maxCustomers?: number;
  maxTicketsPerMonth?: number;
  storageLimitMb?: number;
  isActive?: boolean;
  sortOrder?: number;
  features?: Array<{ key: string; enabled: boolean; limit: number | null }>;
}

export interface SecurityPolicy {
  passwordMinLength: number;
  maxFailedLogins: number;
  lockMinutes: number;
  sessionIdleMinutes: number;
}

export interface MailSettings {
  fromName: string;
  fromEmail: string;
  replyTo: string | null;
}

export interface PlatformSettingsRow {
  id: string;
  defaultLocale: string;
  defaultTheme: string;
  maintenanceMode: boolean;
  maintenanceNote: string | null;
  securityPolicy: SecurityPolicy;
  mailSettings: MailSettings;
  updatedBy: string | null;
  updatedAt: Date;
}

export interface PlatformSettingsPatch {
  defaultLocale?: 'ar' | 'en';
  defaultTheme?: 'light' | 'dark' | 'system';
  maintenanceMode?: boolean;
  maintenanceNote?: string | null;
  securityPolicy?: Partial<SecurityPolicy>;
  mailSettings?: Partial<MailSettings>;
}

export const DEFAULT_SECURITY_POLICY: SecurityPolicy = {
  passwordMinLength: 12,
  maxFailedLogins: 5,
  lockMinutes: 15,
  sessionIdleMinutes: 0
};

export const DEFAULT_MAIL_SETTINGS: MailSettings = {
  fromName: 'NexaDesk',
  fromEmail: 'onboarding@resend.dev',
  replyTo: null
};

export interface PlatformMetrics {
  organizations: { total: number; active: number; suspended: number; trial: number };
  users: number;
  tickets: { total: number; open: number };
  subscriptions: Array<{ plan: string; count: number }>;
}

const OPEN_TICKET_STATUSES = ['open', 'in_progress', 'pending'] as const;
/** Same rule as the team sign-in: five wrong passwords, fifteen minutes locked. */
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

/**
 * Platform administration: the one place that is allowed to look across tenants.
 *
 * Every read here is a deliberate cross-tenant read, and every write is recorded twice over:
 * once in the target organization's own audit trail (so the customer can see what was done to
 * their account) and once in the process log. docs/04-security.md T-21.
 */
@Injectable()
export class PlatformService {
  constructor(
    private readonly platform: PlatformPrismaService,
    private readonly audit: AuditService,
    private readonly platformAudit: PlatformAuditService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly tokens: TokenService
  ) {}

  private get db() {
    return this.platform.db;
  }

  /**
   * The tenant tables (memberships, customers, tickets, subscriptions) are under row level
   * security, and the platform's raw client has no organization, so a direct count reads zero.
   * Every per-organization number therefore comes through the organization's own transaction:
   * the same policies the tenant sees, no bypass.
   */
  /**
   * Per-tenant counts open one transaction each, so they run a few at a time: a full parallel
   * fan-out over every organization exhausts the connection pool and the request fails.
   */
  private async tenantCountsAll(organizationIds: string[]): Promise<Awaited<ReturnType<PlatformService['tenantCounts']>>[]> {
    const results: Awaited<ReturnType<PlatformService['tenantCounts']>>[] = [];
    for (let index = 0; index < organizationIds.length; index += 4) {
      const chunk = organizationIds.slice(index, index + 4);
      results.push(...(await Promise.all(chunk.map((id) => this.tenantCounts(id)))));
    }
    return results;
  }

  private async tenantCounts(organizationId: string): Promise<{
    members: number;
    customers: number;
    tickets: number;
    openTickets: number;
    invoices: number;
    plan: string | null;
    subscriptionStatus: string | null;
    currentPeriodEnd: Date | null;
  }> {
    return this.platform.withOrganization(organizationId, '', async (tx) => {
      const [members, customers, tickets, openTickets, invoices, subscription] = await Promise.all([
        tx.membership.count({ where: { organizationId, deletedAt: null } }),
        tx.customer.count({ where: { organizationId, deletedAt: null } }),
        tx.ticket.count({ where: { organizationId, deletedAt: null } }),
        tx.ticket.count({ where: { organizationId, deletedAt: null, status: { in: [...OPEN_TICKET_STATUSES] } } }),
        tx.invoice.count({ where: { organizationId } }),
        tx.subscription.findFirst({
          where: { organizationId, status: { in: ['trial', 'active', 'past_due', 'canceled'] } },
          orderBy: { createdAt: 'desc' },
          include: { plan: { select: { key: true } } }
        })
      ]);
      return {
        members,
        customers,
        tickets,
        openTickets,
        invoices,
        plan: subscription?.plan.key ?? null,
        subscriptionStatus: subscription?.status ?? null,
        currentPeriodEnd: subscription?.currentPeriodEnd ?? null
      };
    });
  }

  /**
   * A separate sign-in for a separate scope. The account must carry `is_platform_admin`; the
   * session row has no organization. There is no refresh token for platform sessions on
   * purpose: the access token is short lived and the admin signs in again.
   */
  async login(dto: { email: string; password: string }, meta: SessionRequestMeta): Promise<PlatformSessionResult> {
    const user = await this.db.user.findFirst({ where: { email: dto.email, deletedAt: null } });
    // The same lockout the team sign-in uses: five wrong passwords close the door for fifteen
    // minutes, so the platform sign-in cannot be guessed at.
    if (user?.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      throw new UnauthorizedException({ code: 'ACCOUNT_LOCKED', message: 'Too many attempts. Try again later.' });
    }

    // The stored hash is always verified, so a wrong email and a wrong password cost the same.
    const passwordOk = await this.passwords.verify(dto.password, user?.passwordHash ?? 'scrypt$16384$8$1$AAAA$AAAA');
    if (!user || !passwordOk) {
      // Only a wrong password counts as an attempt: the right password from an account that is
      // not a platform administrator must not lock that person out of their own organization.
      if (user) {
        const failed = user.failedLoginCount + 1;
        await this.db.user.update({
          where: { id: user.id },
          data: {
            failedLoginCount: failed,
            lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60000) : null
          }
        });
      }
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Email or password is wrong' });
    }
    if (!user.isPlatformAdmin || !user.emailVerifiedAt || user.status !== 'active') {
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Email or password is wrong' });
    }

    const session = await this.sessions.create(user.id, null, meta);
    const accessToken = await this.tokens.signAccessToken({
      sub: user.id,
      org: '',
      mem: '',
      role: 'platform_admin',
      sid: session.sessionId,
      scope: 'platform'
    });
    await this.db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date(), failedLoginCount: 0 } });
    return {
      accessToken,
      user: { id: user.id, email: user.email, fullName: user.fullName },
      permissions: [...PLATFORM_PERMISSIONS]
    };
  }

  async organizations(query: {
    search?: string;
    status?: string;
    includeTest?: boolean;
    limit: number;
    offset: number;
  }): Promise<{ items: OrganizationRow[]; total: number }> {
    // Test tenants are hidden unless the administrator asks for them: a platform list that opens
    // on thousands of generated names is not a list anybody can work from.
    const where: Prisma.OrganizationWhereInput = { deletedAt: null, ...(query.includeTest ? {} : { isTest: false }) };
    if (query.status) where.status = query.status as Prisma.EnumOrganizationStatusFilter;
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { slug: { contains: query.search, mode: 'insensitive' } }
      ];
    }

    const [rows, total] = await Promise.all([
      this.db.organization.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: query.limit,
        skip: query.offset,
        include: {
          _count: { select: { memberships: true, customers: true, tickets: true } },
          subscriptions: {
            where: { status: { in: ['trial', 'active', 'past_due'] } },
            orderBy: { createdAt: 'desc' },
            take: 1,
            include: { plan: true }
          }
        }
      }),
      this.db.organization.count({ where })
    ]);

    const items = await Promise.all(
      rows.map(async (row) => {
        const counts = await this.tenantCounts(row.id);
        return this.toRow({
          ...row,
          _count: { memberships: counts.members, customers: counts.customers, tickets: counts.tickets },
          subscriptions: counts.plan ? [{ status: counts.subscriptionStatus ?? 'active', plan: { key: counts.plan } }] : []
        });
      })
    );
    return { items, total };
  }

  async organization(id: string): Promise<OrganizationDetail> {
    const row = await this.db.organization.findFirst({
      where: { id, deletedAt: null },
      include: {
        _count: {
          select: { memberships: true, customers: true, tickets: true, invoices: true }
        },
        subscriptions: {
          where: { status: { in: ['trial', 'active', 'past_due', 'canceled'] } },
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: { plan: true }
        }
      }
    });
    if (!row) throw new NotFoundException({ code: 'ORGANIZATION_NOT_FOUND', message: 'No such organization' });

    const counts = await this.tenantCounts(id);
    const owner = row.ownerUserId
      ? await this.db.user.findFirst({ where: { id: row.ownerUserId }, select: { fullName: true, email: true } })
      : null;

    return {
      ...this.toRow({
        ...row,
        _count: { memberships: counts.members, customers: counts.customers, tickets: counts.tickets },
        subscriptions: counts.plan ? [{ status: counts.subscriptionStatus ?? 'active', plan: { key: counts.plan } }] : []
      }),
      ownerName: owner?.fullName ?? null,
      ownerEmail: owner?.email ?? null,
      counts: {
        members: counts.members,
        customers: counts.customers,
        tickets: counts.tickets,
        openTickets: counts.openTickets,
        invoices: counts.invoices
      },
      currentPeriodEnd: counts.currentPeriodEnd
    };
  }

  async suspend(id: string, reason: string, actorUserId: string): Promise<OrganizationRow> {
    const before = await this.db.organization.findFirst({ where: { id, deletedAt: null } });
    if (!before) throw new NotFoundException({ code: 'ORGANIZATION_NOT_FOUND', message: 'No such organization' });

    const row = await this.platform.withOrganization(id, actorUserId, async (tx) => {
      const updated = await tx.organization.update({
        where: { id },
        data: { status: 'suspended', suspendedAt: new Date(), suspendedReason: reason }
      });
      // A suspended organization keeps no live sessions: everyone is signed out at once.
      await tx.userSession.updateMany({
        where: { organizationId: id, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'organization_suspended' }
      });
      await this.audit.record(this.platformTenant(id, actorUserId), {
        action: 'organization.suspended',
        entityType: 'organization',
        entityId: id,
        before: { status: before.status },
        after: { status: 'suspended', reason }
      });
      return updated;
    });
    await this.platformAudit.record(actorUserId, {
      action: 'organization.suspended',
      entityType: 'organization',
      entityId: id,
      before: { status: before.status, name: before.name, slug: before.slug },
      after: { status: 'suspended', reason }
    });

    return this.toRow({ ...row, _count: { memberships: 0, customers: 0, tickets: 0 }, subscriptions: [] });
  }

  async reactivate(id: string, actorUserId: string): Promise<OrganizationRow> {
    const before = await this.db.organization.findFirst({ where: { id, deletedAt: null } });
    if (!before) throw new NotFoundException({ code: 'ORGANIZATION_NOT_FOUND', message: 'No such organization' });

    const row = await this.platform.withOrganization(id, actorUserId, async (tx) => {
      const updated = await tx.organization.update({
        where: { id },
        data: { status: 'active', suspendedAt: null, suspendedReason: null }
      });
      await this.audit.record(this.platformTenant(id, actorUserId), {
        action: 'organization.reactivated',
        entityType: 'organization',
        entityId: id,
        before: { status: before.status, reason: before.suspendedReason },
        after: { status: 'active' }
      });
      return updated;
    });
    await this.platformAudit.record(actorUserId, {
      action: 'organization.reactivated',
      entityType: 'organization',
      entityId: id,
      before: { status: before.status, reason: before.suspendedReason, name: before.name, slug: before.slug },
      after: { status: 'active', name: before.name, slug: before.slug }
    });

    return this.toRow({ ...row, _count: { memberships: 0, customers: 0, tickets: 0 }, subscriptions: [] });
  }

  /** Every plan, including the ones switched off, with how many organizations sit on each. */
  async plans(includeInactive = false): Promise<PlanRow[]> {
    const rows = await this.db.subscriptionPlan.findMany({
      where: includeInactive ? {} : { isActive: true },
      include: { features: { orderBy: { featureKey: 'asc' } } },
      orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }]
    });

    // Subscriptions are a tenant table, so the count comes through each real organization's own
    // transaction. A test tenant on a plan would inflate the number an administrator reads.
    const organizations = await this.db.organization.findMany({
      where: { deletedAt: null, isTest: false },
      select: { id: true }
    });
    const perOrganization = await this.tenantCountsAll(organizations.map((row) => row.id));
    const subscribers = new Map<string, number>();
    for (const row of perOrganization) {
      if (!row.plan) continue;
      subscribers.set(row.plan, (subscribers.get(row.plan) ?? 0) + 1);
    }
    return rows.map((row) => ({
      id: row.id,
      key: row.key,
      name: row.name,
      description: row.description,
      monthlyPrice: row.monthlyPrice.toFixed(2),
      annualPrice: row.annualPrice.toFixed(2),
      currency: row.currency,
      maxUsers: row.maxUsers,
      maxCustomers: row.maxCustomers,
      maxTicketsPerMonth: row.maxTicketsPerMonth,
      storageLimitMb: row.storageLimitMb,
      isActive: row.isActive,
      sortOrder: row.sortOrder,
      features: row.features.map((feature) => ({
        key: feature.featureKey,
        enabled: feature.isEnabled,
        limit: feature.limitValue
      })),
      subscriptionCount: subscribers.get(row.key) ?? 0
    }));
  }

  async createPlan(input: PlanPatch & { key: string; name: string }, actorUserId: string): Promise<PlanRow> {
    const existing = await this.db.subscriptionPlan.findUnique({ where: { key: input.key } });
    if (existing) throw new ConflictException({ code: 'PLAN_KEY_TAKEN', message: 'A plan with that key already exists' });

    const created = await this.platform.withPlatform(actorUserId, (tx) =>
      tx.subscriptionPlan.create({
        data: {
          key: input.key,
          name: input.name,
          description: input.description ?? '',
          monthlyPrice: input.monthlyPrice ?? 0,
          annualPrice: input.annualPrice ?? 0,
          maxUsers: input.maxUsers ?? 1,
          maxCustomers: input.maxCustomers ?? 0,
          maxTicketsPerMonth: input.maxTicketsPerMonth ?? 0,
          storageLimitMb: input.storageLimitMb ?? 0,
          isActive: input.isActive ?? false,
          sortOrder: input.sortOrder ?? 0,
          features: {
            create: (input.features ?? []).map((feature) => ({
              featureKey: feature.key,
              isEnabled: feature.enabled,
              limitValue: feature.limit
            }))
          }
        }
      })
    );

    await this.platformAudit.record(actorUserId, {
      action: 'plan.created',
      entityType: 'plan',
      entityId: created.id,
      after: { key: created.key, name: created.name, isActive: created.isActive }
    });

    // Read back through the unfiltered list: a plan may be created inactive and still has to be returned.
    const rows = await this.plans(true);
    const row = rows.find((plan) => plan.id === created.id);
    if (!row) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'No such plan' });
    return row;
  }

  /**
   * A plan's limits are read live by the entitlement checks, so this changes what every
   * organization on the plan may do from the next request on. The before/after goes into the
   * platform trail, because the change belongs to no single tenant.
   */
  async updatePlan(id: string, patch: PlanPatch, actorUserId: string): Promise<PlanRow> {
    const before = await this.db.subscriptionPlan.findFirst({ where: { id }, include: { features: true } });
    if (!before) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'No such plan' });

    await this.platform.withPlatform(actorUserId, async (tx) => {
      await tx.subscriptionPlan.update({
        where: { id },
        data: {
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.description !== undefined ? { description: patch.description } : {}),
          ...(patch.monthlyPrice !== undefined ? { monthlyPrice: patch.monthlyPrice } : {}),
          ...(patch.annualPrice !== undefined ? { annualPrice: patch.annualPrice } : {}),
          ...(patch.maxUsers !== undefined ? { maxUsers: patch.maxUsers } : {}),
          ...(patch.maxCustomers !== undefined ? { maxCustomers: patch.maxCustomers } : {}),
          ...(patch.maxTicketsPerMonth !== undefined ? { maxTicketsPerMonth: patch.maxTicketsPerMonth } : {}),
          ...(patch.storageLimitMb !== undefined ? { storageLimitMb: patch.storageLimitMb } : {}),
          ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
          ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {})
        }
      });
      for (const feature of patch.features ?? []) {
        await tx.planFeature.upsert({
          where: { planId_featureKey: { planId: id, featureKey: feature.key } },
          create: { planId: id, featureKey: feature.key, isEnabled: feature.enabled, limitValue: feature.limit },
          update: { isEnabled: feature.enabled, limitValue: feature.limit }
        });
      }
    });

    await this.platformAudit.record(actorUserId, {
      action: 'plan.updated',
      entityType: 'plan',
      entityId: id,
      before: {
        name: before.name,
        monthlyPrice: before.monthlyPrice.toFixed(2),
        annualPrice: before.annualPrice.toFixed(2),
        maxUsers: before.maxUsers,
        maxCustomers: before.maxCustomers,
        maxTicketsPerMonth: before.maxTicketsPerMonth,
        storageLimitMb: before.storageLimitMb,
        isActive: before.isActive,
        features: before.features.map((feature) => ({
          key: feature.featureKey,
          enabled: feature.isEnabled,
          limit: feature.limitValue
        }))
      },
      after: patch as unknown as Prisma.InputJsonValue
    });

    const rows = await this.plans(true);
    const updated = rows.find((row) => row.id === id);
    if (!updated) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'No such plan' });
    return updated;
  }

  /**
   * The single settings row (docs/03, ADM-06). `default_locale` and `default_theme` are what a
   * brand new organization starts with; `maintenance_mode` is the platform-wide switch and its
   * note is the text a maintenance notice would show.
   */
  async settings(): Promise<PlatformSettingsRow> {
    const row = await this.db.platformSettings.findFirst({ where: { singleton: true } });
    if (!row) throw new NotFoundException({ code: 'SETTINGS_MISSING', message: 'The settings row is missing' });
    return {
      id: row.id,
      defaultLocale: row.defaultLocale,
      defaultTheme: row.defaultTheme,
      maintenanceMode: row.maintenanceMode,
      maintenanceNote: row.maintenanceNote,
      securityPolicy: { ...DEFAULT_SECURITY_POLICY, ...(row.securityPolicy as Partial<SecurityPolicy>) },
      mailSettings: { ...DEFAULT_MAIL_SETTINGS, ...(row.mailSettings as Partial<MailSettings>) },
      updatedBy: row.updatedBy,
      updatedAt: row.updatedAt
    };
  }

  async updateSettings(patch: PlatformSettingsPatch, actorUserId: string): Promise<PlatformSettingsRow> {
    const before = await this.settings();
    // The two jsonb columns are merged, not replaced: a request that changes one mail field must
    // not wipe the others.
    const row = await this.db.platformSettings.update({
      where: { singleton: true },
      data: {
        ...(patch.defaultLocale !== undefined ? { defaultLocale: patch.defaultLocale } : {}),
        ...(patch.defaultTheme !== undefined ? { defaultTheme: patch.defaultTheme } : {}),
        ...(patch.maintenanceMode !== undefined ? { maintenanceMode: patch.maintenanceMode } : {}),
        ...(patch.maintenanceNote !== undefined ? { maintenanceNote: patch.maintenanceNote } : {}),
        ...(patch.securityPolicy !== undefined
          ? { securityPolicy: { ...before.securityPolicy, ...patch.securityPolicy } }
          : {}),
        ...(patch.mailSettings !== undefined ? { mailSettings: { ...before.mailSettings, ...patch.mailSettings } } : {}),
        updatedBy: actorUserId
      }
    });

    await this.platformAudit.record(actorUserId, {
      action: 'settings.updated',
      entityType: 'platform_settings',
      entityId: row.id,
      before: {
        defaultLocale: before.defaultLocale,
        defaultTheme: before.defaultTheme,
        maintenanceMode: before.maintenanceMode,
        maintenanceNote: before.maintenanceNote,
        securityPolicy: { ...before.securityPolicy },
        mailSettings: { ...before.mailSettings }
      } as Prisma.InputJsonValue,
      after: patch as unknown as Prisma.InputJsonValue
    });

    return this.settings();
  }

  async metrics(): Promise<PlatformMetrics> {
    const [byStatus, users, organizations, plans] = await Promise.all([
      this.db.organization.groupBy({ by: ['status'], where: { deletedAt: null, isTest: false }, _count: { _all: true } }),
      this.db.user.count({ where: { deletedAt: null } }),
      this.db.organization.findMany({ where: { deletedAt: null, isTest: false }, select: { id: true } }),
      this.db.subscriptionPlan.findMany({ select: { id: true, key: true } })
    ]);

    // The ticket and subscription numbers come through each organization's own transaction, so
    // they are the numbers that organization sees, not a raw cross-tenant count.
    const perOrganization = await this.tenantCountsAll(organizations.map((row) => row.id));
    const tickets = perOrganization.reduce((sum, row) => sum + row.tickets, 0);
    const openTickets = perOrganization.reduce((sum, row) => sum + row.openTickets, 0);
    const byPlan = new Map<string, number>();
    for (const row of perOrganization) {
      if (!row.plan) continue;
      byPlan.set(row.plan, (byPlan.get(row.plan) ?? 0) + 1);
    }
    const subscriptions = [...byPlan.entries()].map(([key, count]) => ({ planId: key, _count: { _all: count } }));

    const statusCount = (status: string): number =>
      byStatus.find((row) => row.status === status)?._count._all ?? 0;
    void plans;

    return {
      organizations: {
        total: byStatus.reduce((sum, row) => sum + row._count._all, 0),
        active: statusCount('active'),
        suspended: statusCount('suspended'),
        trial: statusCount('trial')
      },
      users,
      tickets: { total: tickets, open: openTickets },
      subscriptions: subscriptions.map((row) => ({ plan: row.planId, count: row._count._all }))
    };
  }

  /** A tenant context that exists only so the audit writer can reach the target organization. */
  private platformTenant(organizationId: string, userId: string): TenantContext {
    return {
      organizationId,
      userId,
      membershipId: '',
      sessionId: '',
      roleKey: 'platform_admin',
      permissions: new Set<string>()
    };
  }

  private toRow(row: {
    id: string;
    name: string;
    slug: string;
    status: string;
    createdAt: Date;
    suspendedAt: Date | null;
    suspendedReason: string | null;
    _count: { memberships: number; customers: number; tickets: number };
    subscriptions: Array<{ status: string; plan: { key: string } }>;
  }): OrganizationRow {
    const subscription = row.subscriptions[0];
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      status: row.status,
      createdAt: row.createdAt,
      suspendedAt: row.suspendedAt,
      suspendedReason: row.suspendedReason,
      counts: { members: row._count.memberships, customers: row._count.customers, tickets: row._count.tickets },
      plan: subscription?.plan.key ?? null,
      subscriptionStatus: subscription?.status ?? null
    };
  }
}
