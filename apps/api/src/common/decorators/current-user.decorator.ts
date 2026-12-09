import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { TenantContext } from '../../database/tenant-context';

export interface AuthenticatedRequest extends Request {
  tenant?: TenantContext;
  requestId?: string;
}

export const CurrentTenant = createParamDecorator((_data: unknown, context: ExecutionContext): TenantContext => {
  const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
  if (!request.tenant) throw new Error('CurrentTenant used on a route without a tenant context');
  return request.tenant;
});
