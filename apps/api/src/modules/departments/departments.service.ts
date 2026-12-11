import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';
import { AuditService } from '../audit/audit.service';

export interface DepartmentRow {
  id: string;
  name: string;
  description: string | null;
  status: string;
  managerMembershipId: string | null;
  createdAt: Date;
}

@Injectable()
export class DepartmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService
  ) {}

  async list(tenant: TenantContext): Promise<DepartmentRow[]> {
    const rows = await this.prisma.scoped.department.findMany({
      where: { organizationId: tenant.organizationId, deletedAt: null },
      orderBy: { createdAt: 'asc' }
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      status: row.status,
      managerMembershipId: row.managerMembershipId,
      createdAt: row.createdAt
    }));
  }

  async create(tenant: TenantContext, input: { name: string; description?: string }): Promise<DepartmentRow> {
    const duplicate = await this.prisma.scoped.department.findFirst({
      where: { organizationId: tenant.organizationId, name: input.name, deletedAt: null }
    });
    if (duplicate) {
      throw new BadRequestException({ code: 'DEPARTMENT_EXISTS', message: 'A department with that name already exists' });
    }
    const created = await this.prisma.scoped.department.create({
      data: {
        organizationId: tenant.organizationId,
        name: input.name,
        description: input.description ?? null,
        createdByMembershipId: tenant.membershipId || null
      }
    });
    return {
      id: created.id,
      name: created.name,
      description: created.description,
      status: created.status,
      managerMembershipId: created.managerMembershipId,
      createdAt: created.createdAt
    };
  }

  async update(
    tenant: TenantContext,
    id: string,
    input: { name?: string; description?: string | null; managerMembershipId?: string | null; status?: 'active' | 'archived' }
  ): Promise<DepartmentRow> {
    const existing = await this.prisma.scoped.department.findFirst({
      where: { id, organizationId: tenant.organizationId, deletedAt: null }
    });
    if (!existing) throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found' });

    if (input.managerMembershipId) {
      const member = await this.prisma.scoped.membership.findFirst({
        where: { id: input.managerMembershipId, organizationId: tenant.organizationId, deletedAt: null }
      });
      if (!member) throw new BadRequestException({ code: 'MEMBER_NOT_FOUND', message: 'That member is not in this organization' });
    }

    const updated = await this.prisma.scoped.department.update({ where: { id }, data: { ...input } });
    return {
      id: updated.id,
      name: updated.name,
      description: updated.description,
      status: updated.status,
      managerMembershipId: updated.managerMembershipId,
      createdAt: updated.createdAt
    };
  }

  /** Archived rather than removed: tickets keep their department reference. */
  /** The members linked to a department (docs/05 §3). */
  async members(tenant: TenantContext, id: string): Promise<Array<{ membershipId: string; fullName: string; email: string }>> {
    const department = await this.prisma.scoped.department.findFirst({
      where: { id, organizationId: tenant.organizationId, deletedAt: null },
      select: { id: true }
    });
    if (!department) throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found' });

    const links = await this.prisma.scoped.membershipDepartment.findMany({
      where: { departmentId: id, organizationId: tenant.organizationId },
      include: { membership: { include: { user: { select: { fullName: true, email: true } } } } },
      orderBy: { createdAt: 'asc' }
    });
    return links.map((link) => ({
      membershipId: link.membershipId,
      fullName: link.membership.user.fullName,
      email: link.membership.user.email
    }));
  }

  /**
   * Replaces the department's members in one call: the set the caller sends is the set that ends
   * up linked, which keeps the ticket scope easy to reason about. A membership that is not in
   * this organization is refused, and a link that already exists is not duplicated.
   */
  async setMembers(tenant: TenantContext, id: string, membershipIds: string[]): Promise<{ count: number }> {
    const department = await this.prisma.scoped.department.findFirst({
      where: { id, organizationId: tenant.organizationId, deletedAt: null },
      select: { id: true }
    });
    if (!department) throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found' });

    const unique = [...new Set(membershipIds)];
    if (unique.length > 0) {
      const found = await this.prisma.scoped.membership.findMany({
        where: { id: { in: unique }, organizationId: tenant.organizationId, deletedAt: null },
        select: { id: true }
      });
      if (found.length !== unique.length) {
        throw new BadRequestException({ code: 'MEMBERSHIP_NOT_FOUND', message: 'One of the members does not belong to this organization' });
      }
    }

    await this.prisma.withTenantTransaction(tenant, async (tx) => {
      await tx.membershipDepartment.deleteMany({ where: { departmentId: id, organizationId: tenant.organizationId } });
      if (unique.length > 0) {
        await tx.membershipDepartment.createMany({
          data: unique.map((membershipId) => ({ organizationId: tenant.organizationId, membershipId, departmentId: id })),
          skipDuplicates: true
        });
      }
      await this.audit.record(tenant, {
        action: 'department.members_changed',
        entityType: 'department',
        entityId: id,
        after: { membershipIds: unique }
      });
    });
    return { count: unique.length };
  }

  async archive(tenant: TenantContext, id: string): Promise<void> {
    const existing = await this.prisma.scoped.department.findFirst({
      where: { id, organizationId: tenant.organizationId, deletedAt: null }
    });
    if (!existing) throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found' });
    await this.prisma.scoped.department.update({
      where: { id },
      data: { status: 'archived', deletedAt: new Date() }
    });
  }
}
