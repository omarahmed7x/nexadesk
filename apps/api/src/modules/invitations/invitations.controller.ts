import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { InvitationsService } from './invitations.service';

const inviteSchema = z.object({ email: z.string().trim().toLowerCase().email(), roleId: z.string().uuid() });
const acceptSchema = z.object({
  token: z.string().min(20).max(200),
  fullName: z.string().trim().min(2).max(120).optional(),
  password: z.string().min(12).max(128).optional()
});

@ApiTags('invitations')
@Controller('invitations')
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Get()
  @RequirePermissions('users.invite')
  @ApiOperation({ summary: 'Pending invitations of the current organization' })
  list(@CurrentTenant() tenant: TenantContext) {
    return this.invitations.list(tenant);
  }

  @Post()
  @RequirePermissions('users.invite')
  @ApiOperation({ summary: 'Invite an email address into the organization with one role' })
  invite(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(inviteSchema)) body: { email: string; roleId: string }
  ) {
    return this.invitations.invite(tenant, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('users.invite')
  @ApiOperation({ summary: 'Revoke a pending invitation' })
  async revoke(@CurrentTenant() tenant: TenantContext, @Param('id') id: string): Promise<void> {
    await this.invitations.revoke(tenant, id);
  }

  @Public()
  @Post('accept')
  @ApiOperation({ summary: 'Accept an invitation. Adds a membership in the inviting organization only.' })
  accept(@Body(new ZodValidationPipe(acceptSchema)) body: { token: string; fullName?: string; password?: string }) {
    return this.invitations.accept(body);
  }
}
