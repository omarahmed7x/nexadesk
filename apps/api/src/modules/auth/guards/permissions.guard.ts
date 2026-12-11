import { CanActivate, ExecutionContext, ForbiddenException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AnyPermission } from '@nexadesk/shared';
import type { AuthenticatedRequest } from '../../../common/decorators/current-user.decorator';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';
import { ANY_PERMISSIONS_KEY, PERMISSIONS_KEY } from '../../../common/decorators/require-permissions.decorator';

/**
 * Server-side permission enforcement. Hiding a button in the interface is a courtesy;
 * this is the check that actually protects the data.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const required = this.reflector.getAllAndOverride<AnyPermission[] | undefined>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass()
    ]);
    const anyOf = this.reflector.getAllAndOverride<AnyPermission[] | undefined>(ANY_PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass()
    ]);
    // A route may ask for all of these, or for at least one of those; both are declarations.
    const declared = required !== undefined || anyOf !== undefined;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    if (request.platform) {
      if (!declared) {
        throw new InternalServerErrorException({
          code: 'PERMISSIONS_NOT_DECLARED',
          message: 'This route does not declare its permissions'
        });
      }
      if ((required?.length ?? 0) === 0 && !anyOf) return true;
      const notHeld = (required ?? []).filter((permission) => !request.platform!.permissions.has(permission));
      if (anyOf && !anyOf.some((permission) => request.platform!.permissions.has(permission))) {
        notHeld.push(...anyOf);
      }
      if (notHeld.length > 0) {
        throw new ForbiddenException({
          code: 'PERMISSION_DENIED',
          message: 'You do not have permission for this action',
          details: { missing: notHeld }
        });
      }
      return true;
    }

    const tenant = request.tenant;
    if (!tenant) throw new ForbiddenException({ code: 'NO_TENANT_CONTEXT', message: 'No organization context' });

    if (!declared) {
      // A protected route that declares nothing is a bug, not an open door.
      throw new InternalServerErrorException({
        code: 'PERMISSIONS_NOT_DECLARED',
        message: 'This route does not declare its permissions'
      });
    }

    if ((required?.length ?? 0) === 0 && !anyOf) return true;

    const missing = (required ?? []).filter((permission) => !tenant.permissions.has(permission));
    if (anyOf && !anyOf.some((permission) => tenant.permissions.has(permission))) {
      missing.push(...anyOf);
    }
    if (missing.length > 0) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'You do not have permission for this action',
        details: { missing }
      });
    }
    return true;
  }
}
