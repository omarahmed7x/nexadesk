import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';
import { AuditService } from '../audit/audit.service';

/**
 * What the security screen controls: the organization's own session idle timeout. The sign-in rules
 * (lockout, password composition) are platform policy and deliberately not part of this response —
 * showing them here would suggest an organization can change them, which it cannot.
 */
export interface OrganizationSecuritySettings {
  sessionIdleMinutes: number | null;
}

export interface OrganizationSettings {
  /** Whether the organization asks customers for a rating (docs/06 §6). */
  csatEnabled: boolean;
}

/**
 * The organization's own settings (docs/07-api.md). Small on purpose: each switch here is one the
 * product actually honours, so the screen and the behaviour can never disagree.
 */
@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService
  ) {}

  async get(tenant: TenantContext): Promise<OrganizationSettings> {
    const row = await this.prisma.scoped.organization.findUnique({
      where: { id: tenant.organizationId },
      select: { csatEnabled: true }
    });
    return { csatEnabled: row?.csatEnabled ?? true };
  }

  async update(tenant: TenantContext, patch: Partial<OrganizationSettings>): Promise<OrganizationSettings> {
    const before = await this.get(tenant);
    if (patch.csatEnabled !== undefined && patch.csatEnabled !== before.csatEnabled) {
      await this.prisma.scoped.organization.update({
        where: { id: tenant.organizationId },
        data: { csatEnabled: patch.csatEnabled }
      });
      await this.audit.record(tenant, {
        action: 'settings.csat_changed',
        entityType: 'organization',
        entityId: tenant.organizationId,
        before: { csatEnabled: before.csatEnabled },
        after: { csatEnabled: patch.csatEnabled }
      });
    }
    return this.get(tenant);
  }

  async getSecurity(tenant: TenantContext): Promise<OrganizationSecuritySettings> {
    const row = await this.prisma.scoped.organization.findUnique({
      where: { id: tenant.organizationId },
      select: { sessionIdleMinutes: true }
    });
    return { sessionIdleMinutes: row?.sessionIdleMinutes ?? null };
  }

  async updateSecurity(
    tenant: TenantContext,
    patch: { sessionIdleMinutes?: number | null }
  ): Promise<OrganizationSecuritySettings> {
    const before = await this.getSecurity(tenant);
    if (patch.sessionIdleMinutes !== undefined && patch.sessionIdleMinutes !== before.sessionIdleMinutes) {
      await this.prisma.scoped.organization.update({
        where: { id: tenant.organizationId },
        data: { sessionIdleMinutes: patch.sessionIdleMinutes }
      });
      await this.audit.record(tenant, {
        action: 'settings.security_changed',
        entityType: 'organization',
        entityId: tenant.organizationId,
        before: { sessionIdleMinutes: before.sessionIdleMinutes },
        after: { sessionIdleMinutes: patch.sessionIdleMinutes }
      });
    }
    return this.getSecurity(tenant);
  }

  /** Read by the CSAT paths: an organization that turned the feature off asks nobody. */
  async csatEnabled(organizationId: string): Promise<boolean> {
    const row = await this.prisma.unscoped.organization.findUnique({
      where: { id: organizationId },
      select: { csatEnabled: true }
    });
    return row?.csatEnabled ?? true;
  }
}
