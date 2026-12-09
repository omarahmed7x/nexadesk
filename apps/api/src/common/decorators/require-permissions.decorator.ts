import { SetMetadata } from '@nestjs/common';
import type { TenantPermission } from '@nexadesk/shared';

export const PERMISSIONS_KEY = 'nexadesk:permissions';

/**
 * Declares the permissions a route requires (all of them must be held).
 * Every tenant route must carry this or @Public: the guard refuses a route that
 * declares neither, so a new endpoint cannot ship unprotected by omission.
 */
export const RequirePermissions = (
  ...permissions: TenantPermission[]
): MethodDecorator & ClassDecorator => SetMetadata(PERMISSIONS_KEY, permissions);

/**
 * Authenticated, but no specific permission: the signed-in user's own profile and
 * sessions. Distinct from @Public (no session at all).
 */
export const RequireAuth = (): MethodDecorator & ClassDecorator => SetMetadata(PERMISSIONS_KEY, []);
