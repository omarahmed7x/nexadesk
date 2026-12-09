import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { RolesService, type RoleRow } from './roles.service';

const createRoleSchema = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(200).optional(),
  permissionKeys: z.array(z.string().min(3)).max(200).default([])
});
const updateRoleSchema = createRoleSchema.partial();

@ApiTags('roles')
@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  @RequirePermissions('roles.view')
  @ApiOperation({ summary: 'Roles of the current organization with their permissions' })
  list(@CurrentTenant() tenant: TenantContext): Promise<RoleRow[]> {
    return this.roles.list(tenant);
  }

  @Get('permissions')
  @RequirePermissions('permissions.view')
  @ApiOperation({ summary: 'The full permission catalogue' })
  catalogue(@CurrentTenant() tenant: TenantContext) {
    return this.roles.catalogue(tenant);
  }

  @Post()
  @RequirePermissions('roles.create')
  @ApiOperation({ summary: 'Create a custom role' })
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(createRoleSchema)) body: { name: string; description?: string; permissionKeys: string[] }
  ): Promise<RoleRow> {
    return this.roles.create(tenant, body);
  }

  @Patch(':id')
  @RequirePermissions('roles.update')
  @ApiOperation({ summary: 'Rename a role or change its permissions' })
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateRoleSchema)) body: { name?: string; description?: string; permissionKeys?: string[] }
  ): Promise<RoleRow> {
    return this.roles.update(tenant, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('roles.delete')
  @ApiOperation({ summary: 'Delete an unused custom role' })
  async remove(@CurrentTenant() tenant: TenantContext, @Param('id') id: string): Promise<void> {
    await this.roles.remove(tenant, id);
  }
}
