import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { TenantContext } from '../../database/tenant-context';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface MemberActivityRow {
  id: string;
  at: Date;
  source: 'audit' | 'ticket';
  action: string;
  entityType: string;
  entityId: string | null;
  detail: string | null;
  ticketNumber: string | null;
  ticketSubject: string | null;
}

export interface UserRow {
  membershipId: string;
  userId: string;
  fullName: string;
  email: string;
  status: string;
  roleId: string;
  roleKey: string;
  joinedAt: Date | null;
  lastLoginAt: Date | null;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService
  ) {}

  /**
   * Every query here goes through the scoped client, so the organization comes from the
   * request's tenant context and never from a parameter the caller can influence.
   */
  async list(tenant: TenantContext): Promise<UserRow[]> {
    const memberships = await this.prisma.scoped.membership.findMany({
      where: { organizationId: tenant.organizationId, deletedAt: null },
      include: { user: true, role: true },
      orderBy: { createdAt: 'asc' }
    });

    return memberships.map((membership) => ({
      membershipId: membership.id,
      userId: membership.userId,
      fullName: membership.user.fullName,
      email: membership.user.email,
      status: membership.status,
      roleId: membership.roleId,
      roleKey: membership.role.key,
      joinedAt: membership.joinedAt,
      lastLoginAt: membership.user.lastLoginAt
    }));
  }

  /**
   * USR-10: what one member did in this organization.
   *
   * Two trails answer it: the organization audit log (who changed what, with the request context)
   * and the ticket activity feed (assignments, status moves, notes). They are merged by time so the
   * screen can show one line per event instead of two lists the reader has to interleave.
   */
  async activity(tenant: TenantContext, membershipId: string, limit: number): Promise<MemberActivityRow[]> {
    const membership = await this.prisma.scoped.membership.findFirst({
      where: { id: membershipId, organizationId: tenant.organizationId, deletedAt: null },
      select: { id: true, userId: true }
    });
    if (!membership) throw new NotFoundException({ code: 'MEMBERSHIP_NOT_FOUND', message: 'Member not found' });

    const [auditRows, ticketRows] = await Promise.all([
      this.prisma.scoped.auditLog.findMany({
        where: { organizationId: tenant.organizationId, actorUserId: membership.userId },
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: { id: true, action: true, entityType: true, entityId: true, createdAt: true }
      }),
      this.prisma.scoped.ticketActivity.findMany({
        where: { organizationId: tenant.organizationId, actorMembershipId: membershipId },
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: {
          id: true,
          action: true,
          field: true,
          fromValue: true,
          toValue: true,
          createdAt: true,
          ticket: { select: { id: true, ticketNumber: true, subject: true } }
        }
      })
    ]);

    const merged: MemberActivityRow[] = [
      ...auditRows.map((row) => ({
        id: `audit-${row.id}`,
        at: row.createdAt,
        source: 'audit' as const,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        detail: null as string | null,
        ticketNumber: null as string | null,
        ticketSubject: null as string | null
      })),
      ...ticketRows.map((row) => ({
        id: `ticket-${row.id}`,
        at: row.createdAt,
        source: 'ticket' as const,
        action: row.action,
        entityType: 'ticket',
        entityId: row.ticket.id,
        // A status move reads well ("status: open -> resolved"); an id does not, and the reader
        // already knows who the actor is, so a UUID is dropped rather than shown.
        detail:
          [row.field, row.fromValue, row.toValue]
            .filter(Boolean)
            .filter((value) => !UUID.test(value as string))
            .join(' -> ') || null,
        ticketNumber: row.ticket.ticketNumber,
        ticketSubject: row.ticket.subject
      }))
    ];

    return merged.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit);
  }

  async changeRole(tenant: TenantContext, membershipId: string, roleId: string): Promise<void> {
    const membership = await this.prisma.scoped.membership.findFirst({
      where: { id: membershipId, organizationId: tenant.organizationId, deletedAt: null }
    });
    if (!membership) throw new NotFoundException({ code: 'MEMBERSHIP_NOT_FOUND', message: 'Member not found' });

    const role = await this.prisma.scoped.role.findFirst({
      where: { id: roleId, organizationId: tenant.organizationId }
    });
    if (!role) throw new BadRequestException({ code: 'ROLE_NOT_FOUND', message: 'Role does not belong to this organization' });

    if (membership.userId === tenant.userId && membership.roleId !== roleId) {
      // Changing your own role is how an owner would lock themselves out.
      throw new ForbiddenException({ code: 'CANNOT_CHANGE_OWN_ROLE', message: 'You cannot change your own role' });
    }

    await this.guardLastOwner(tenant, membershipId, role.key);
    const previous = await this.prisma.scoped.role.findUnique({ where: { id: membership.roleId }, select: { key: true } });
    await this.prisma.scoped.membership.update({ where: { id: membershipId }, data: { roleId } });
    await this.audit.record(tenant, {
      action: 'user.role_changed',
      entityType: 'membership',
      entityId: membershipId,
      before: { role: previous?.key ?? null },
      after: { role: role.key }
    });
  }

  async setStatus(tenant: TenantContext, membershipId: string, status: 'active' | 'suspended'): Promise<void> {
    const membership = await this.prisma.scoped.membership.findFirst({
      where: { id: membershipId, organizationId: tenant.organizationId, deletedAt: null },
      include: { role: true }
    });
    if (!membership) throw new NotFoundException({ code: 'MEMBERSHIP_NOT_FOUND', message: 'Member not found' });
    if (membership.userId === tenant.userId) {
      throw new ForbiddenException({ code: 'CANNOT_SUSPEND_SELF', message: 'You cannot change your own status' });
    }
    if (status !== 'active') await this.guardLastOwner(tenant, membershipId, 'suspended');

    await this.prisma.scoped.membership.update({ where: { id: membershipId }, data: { status } });
    await this.audit.record(tenant, {
      action: 'user.status_changed',
      entityType: 'membership',
      entityId: membershipId,
      before: { status: membership.status },
      after: { status }
    });
    if (status !== 'active') {
      // A suspended member keeps no live session.
      await this.prisma.unscoped.userSession.updateMany({
        where: { userId: membership.userId, organizationId: tenant.organizationId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'membership_suspended' }
      });
    }
  }

  /** Removing the last active owner would leave the organization unmanageable (PERM-06). */
  private async guardLastOwner(tenant: TenantContext, membershipId: string, nextRoleKey: string): Promise<void> {
    const membership = await this.prisma.scoped.membership.findFirst({ where: { id: membershipId } });
    if (!membership) return;
    const currentRole = await this.prisma.scoped.role.findFirst({ where: { id: membership.roleId } });
    if (currentRole?.key !== 'owner') return;

    const owners = await this.prisma.scoped.membership.count({
      where: { organizationId: tenant.organizationId, deletedAt: null, status: 'active', role: { key: 'owner' } }
    });
    if (owners <= 1 && nextRoleKey !== 'owner') {
      throw new BadRequestException({
        code: 'LAST_OWNER',
        message: 'The organization needs at least one active owner. Promote someone else first.'
      });
    }
  }
}
