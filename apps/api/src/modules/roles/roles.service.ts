import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { TenantContext } from '../../database/tenant-context';

export interface RoleRow {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  isEditable: boolean;
  permissionKeys: string[];
  memberCount: number;
}

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService
  ) {}

  async list(tenant: TenantContext): Promise<RoleRow[]> {
    const roles = await this.prisma.scoped.role.findMany({
      // The portal role is for customer accounts, never for a team membership, so it is not part
      // of the team role list.
      where: { organizationId: tenant.organizationId, key: { not: 'portal_customer' } },
      include: { rolePermissions: { include: { permission: true } }, _count: { select: { memberships: true } } },
      orderBy: { createdAt: 'asc' }
    });

    return roles.map((role) => ({
      id: role.id,
      key: role.key,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      isEditable: role.isEditable,
      permissionKeys: role.rolePermissions.map((grant) => grant.permission.key).sort(),
      memberCount: role._count.memberships
    }));
  }

  async create(tenant: TenantContext, input: { name: string; description?: string; permissionKeys: string[] }): Promise<RoleRow> {
    await this.assertPermissionsExist(input.permissionKeys);
    const key = await this.uniqueKey(tenant, input.name);

    const role = await this.prisma.scoped.role.create({
      data: {
        organizationId: tenant.organizationId,
        key,
        name: input.name,
        description: input.description ?? null,
        isSystem: false,
        isEditable: true
      }
    });
    await this.replacePermissions(tenant, role.id, input.permissionKeys);
    await this.audit.record(tenant, {
      action: 'role.created',
      entityType: 'role',
      entityId: role.id,
      after: { name: role.name, permissionCount: input.permissionKeys.length }
    });
    return (await this.list(tenant)).find((entry) => entry.id === role.id) as RoleRow;
  }

  async update(
    tenant: TenantContext,
    roleId: string,
    input: { name?: string; description?: string | null; permissionKeys?: string[] }
  ): Promise<RoleRow> {
    const role = await this.prisma.scoped.role.findFirst({ where: { id: roleId, organizationId: tenant.organizationId } });
    if (!role) throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found' });
    if (!role.isEditable || role.isSystem) {
      throw new ForbiddenException({ code: 'ROLE_NOT_EDITABLE', message: 'System roles cannot be changed' });
    }
    if (input.permissionKeys) await this.assertPermissionsExist(input.permissionKeys);

    await this.prisma.scoped.role.update({
      where: { id: roleId },
      data: {
        ...(input.name ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {})
      }
    });
    if (input.permissionKeys) await this.replacePermissions(tenant, roleId, input.permissionKeys);
    return (await this.list(tenant)).find((entry) => entry.id === roleId) as RoleRow;
  }

  async remove(tenant: TenantContext, roleId: string): Promise<void> {
    const role = await this.prisma.scoped.role.findFirst({
      where: { id: roleId, organizationId: tenant.organizationId },
      include: { _count: { select: { memberships: true, invitations: true } } }
    });
    if (!role) throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found' });
    if (role.isSystem || !role.isEditable) {
      throw new ForbiddenException({ code: 'ROLE_NOT_EDITABLE', message: 'System roles cannot be deleted' });
    }
    if (role.key === 'owner') {
      throw new ForbiddenException({ code: 'OWNER_ROLE_PROTECTED', message: 'The owner role cannot be deleted' });
    }
    if (role._count.memberships > 0 || role._count.invitations > 0) {
      throw new BadRequestException({
        code: 'ROLE_IN_USE',
        message: 'Move the members and pending invitations to another role first'
      });
    }
    await this.prisma.scoped.role.delete({ where: { id: roleId } });
  }

  async catalogue(tenant: TenantContext) {
    // The catalogue is platform data, readable by any tenant with permissions.view.
    const permissions = await this.prisma.unscoped.permission.findMany({ orderBy: [{ resource: 'asc' }, { key: 'asc' }] });
    return permissions.map((permission) => ({
      key: permission.key,
      resource: permission.resource,
      action: permission.action,
      description: permission.description
    }));
  }

  private async replacePermissions(tenant: TenantContext, roleId: string, permissionKeys: string[]): Promise<void> {
    const permissions = await this.prisma.unscoped.permission.findMany({ where: { key: { in: permissionKeys } } });
    await this.prisma.scoped.rolePermission.deleteMany({ where: { roleId } });
    if (permissions.length > 0) {
      await this.prisma.scoped.rolePermission.createMany({
        data: permissions.map((permission) => ({ roleId, permissionId: permission.id }))
      });
    }
  }

  private async assertPermissionsExist(keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    const found = await this.prisma.unscoped.permission.count({ where: { key: { in: keys } } });
    if (found !== keys.length) {
      throw new BadRequestException({ code: 'UNKNOWN_PERMISSION', message: 'One or more permissions do not exist' });
    }
  }

  private async uniqueKey(tenant: TenantContext, name: string): Promise<string> {
    const base =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 30) || 'role';
    let candidate = base;
    let attempt = 1;
    while (await this.prisma.scoped.role.findFirst({ where: { organizationId: tenant.organizationId, key: candidate } })) {
      attempt += 1;
      candidate = `${base}-${attempt}`;
    }
    return candidate;
  }
}
