import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { TenantContext } from '../../database/tenant-context';
import { AuditService, type AuditLogList } from './audit.service';

const listQuerySchema = z.object({
  action: z.string().trim().max(80).optional(),
  entityType: z.string().trim().max(40).optional(),
  entityId: z.string().uuid().optional(),
  actorUserId: z.string().uuid().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0)
});

@ApiTags('audit')
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  /** The trail itself, newest first (docs/04-security.md T-20, ISO-11). */
  @Get()
  @RequirePermissions('audit_logs.view')
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(listQuerySchema)) query: z.infer<typeof listQuerySchema>
  ): Promise<AuditLogList> {
    return this.audit.list(tenant, query);
  }

  /** Only the actions this organization actually has, so the filter lists real choices. */
  @Get('actions')
  @RequirePermissions('audit_logs.view')
  actions(@CurrentTenant() tenant: TenantContext): Promise<string[]> {
    return this.audit.actions(tenant);
  }
}
