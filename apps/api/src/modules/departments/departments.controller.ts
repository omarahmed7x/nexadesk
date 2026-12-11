import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { DepartmentsService, type DepartmentRow } from './departments.service';

const createSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).optional()
});
const updateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(500).nullish(),
  managerMembershipId: z.string().uuid().nullish(),
  status: z.enum(['active', 'archived']).optional()
});
const idSchema = z.object({ id: z.string().uuid() });
const membersSchema = z.object({ membershipIds: z.array(z.string().uuid()).max(200) });

@ApiTags('departments')
@Controller('departments')
export class DepartmentsController {
  constructor(private readonly departments: DepartmentsService) {}

  @Get()
  @RequirePermissions('departments.view')
  @ApiOperation({ summary: 'Departments of the current organization' })
  list(@CurrentTenant() tenant: TenantContext): Promise<DepartmentRow[]> {
    return this.departments.list(tenant);
  }

  @Post()
  @RequirePermissions('departments.create')
  @ApiOperation({ summary: 'Create a department' })
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(createSchema)) body: { name: string; description?: string }
  ): Promise<DepartmentRow> {
    return this.departments.create(tenant, body);
  }

  @Patch(':id')
  @RequirePermissions('departments.update')
  @ApiOperation({ summary: 'Rename a department, set its manager, or archive it' })
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(updateSchema)) body: { name?: string; description?: string | null; managerMembershipId?: string | null; status?: 'active' | 'archived' }
  ): Promise<DepartmentRow> {
    return this.departments.update(tenant, params.id, body);
  }

  @Get(':id/members')
  @RequirePermissions('departments.view')
  @ApiOperation({ summary: 'Members linked to a department' })
  members(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<Array<{ membershipId: string; fullName: string; email: string }>> {
    return this.departments.members(tenant, params.id);
  }

  @Put(':id/members')
  @RequirePermissions('departments.members.manage')
  @ApiOperation({ summary: 'Replace the members linked to a department' })
  setMembers(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string },
    @Body(new ZodValidationPipe(membersSchema)) body: { membershipIds: string[] }
  ): Promise<{ count: number }> {
    return this.departments.setMembers(tenant, params.id, body.membershipIds);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('departments.delete')
  @ApiOperation({ summary: 'Archive a department' })
  async archive(
    @CurrentTenant() tenant: TenantContext,
    @Param(new ZodValidationPipe(idSchema)) params: { id: string }
  ): Promise<void> {
    await this.departments.archive(tenant, params.id);
  }
}
