import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { UsersService, type UserRow } from './users.service';

const changeRoleSchema = z.object({ roleId: z.string().uuid() });
const statusSchema = z.object({ status: z.enum(['active', 'suspended']) });

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermissions('users.view')
  @ApiOperation({ summary: 'Members of the current organization' })
  list(@CurrentTenant() tenant: TenantContext): Promise<UserRow[]> {
    return this.users.list(tenant);
  }

  @Patch(':id/role')
  @RequirePermissions('users.role.assign')
  @ApiOperation({ summary: 'Change the role of one member' })
  async changeRole(
    @CurrentTenant() tenant: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(changeRoleSchema)) body: { roleId: string }
  ): Promise<{ status: string }> {
    await this.users.changeRole(tenant, id, body.roleId);
    return { status: 'updated' };
  }

  @Patch(':id/status')
  @RequirePermissions('users.deactivate')
  @ApiOperation({ summary: 'Activate or suspend one member' })
  async setStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(statusSchema)) body: { status: 'active' | 'suspended' }
  ): Promise<{ status: string }> {
    await this.users.setStatus(tenant, id, body.status);
    return { status: body.status };
  }
}
