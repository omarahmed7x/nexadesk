import { SetMetadata } from '@nestjs/common';
import type { AnyPermission } from '@nexadesk/shared';

export const PERMISSIONS_KEY = 'nexadesk:permissions';
export const ANY_PERMISSIONS_KEY = 'nexadesk:anyPermissions';

/**
 * Declares the permissions a route requires (all of them must be held).
 * Every tenant route must carry this or @Public: the guard refuses a route that
 * declares neither, so a new endpoint cannot ship unprotected by omission.
 */
export const RequirePermissions = (
  ...permissions: AnyPermission[]
): MethodDecorator & ClassDecorator => SetMetadata(PERMISSIONS_KEY, permissions);

/**
 * Declares that a route needs at least one of these permissions.
 *
 * Used where the catalogue separates a narrow right from the broad one: assigning a ticket to
 * yourself is `tickets.assign.self`, assigning it to anybody is `tickets.assign`, and a holder of
 * only the narrow right must still reach the same endpoint.
 */
export const RequireAnyPermissions = (
  ...permissions: AnyPermission[]
): MethodDecorator & ClassDecorator => SetMetadata(ANY_PERMISSIONS_KEY, permissions);

/**
 * Authenticated, but no specific permission: the signed-in user's own profile and
 * sessions. Distinct from @Public (no session at all).
 */
export const RequireAuth = (): MethodDecorator & ClassDecorator => SetMetadata(PERMISSIONS_KEY, []);
