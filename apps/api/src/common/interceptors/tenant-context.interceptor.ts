import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import type { AuthenticatedRequest } from '../decorators/current-user.decorator';
import { runWithTenant } from '../../database/tenant-context';

/**
 * Everything downstream of the guards, including Prisma queries inside the handler,
 * runs inside the request's tenant context. AsyncLocalStorage follows the async chain,
 * so concurrent requests never see each other's organization.
 */
@Injectable()
export class TenantContextInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const tenant = request.tenant;
    if (!tenant) return next.handle();

    return new Observable((subscriber) =>
      runWithTenant(tenant, () => next.handle().subscribe(subscriber))
    );
  }
}
