import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';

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
  constructor(private readonly prisma: PrismaService) {}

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
