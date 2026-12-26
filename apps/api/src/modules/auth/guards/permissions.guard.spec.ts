import { ForbiddenException, InternalServerErrorException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { PermissionsGuard } from './permissions.guard';
import { ANY_PERMISSIONS_KEY, PERMISSIONS_KEY } from '../../../common/decorators/require-permissions.decorator';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';

/**
 * TST-02 and PERM-11: the guard decides from the request it is given, every time.
 *
 * PERM-11 asks that editing a role's permissions takes effect on the next request. That is a
 * property of this guard — it must not remember anything between calls — so it is tested here at
 * the unit level, where the second call can be made with the same guard instance and a changed
 * permission set.
 */
interface Metadata {
  public?: boolean;
  required?: string[];
  anyOf?: string[];
}

function reflectorFor(metadata: Metadata) {
  return {
    getAllAndOverride: (key: string) => {
      if (key === IS_PUBLIC_KEY) return metadata.public;
      if (key === PERMISSIONS_KEY) return metadata.required;
      if (key === ANY_PERMISSIONS_KEY) return metadata.anyOf;
      return undefined;
    }
  };
}

function contextFor(request: Record<string, unknown>): ExecutionContext {
  return {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => request })
  } as unknown as ExecutionContext;
}

const tenantRequest = (permissions: string[]) => ({
  tenant: { organizationId: 'org-1', userId: 'user-1', permissions: new Set(permissions) }
});

describe('PermissionsGuard', () => {
  it('lets a public route through without a session', () => {
    const guard = new PermissionsGuard(reflectorFor({ public: true }) as never);
    expect(guard.canActivate(contextFor({}))).toBe(true);
  });

  it('refuses a protected route that declares nothing, as a bug rather than an open door', () => {
    const guard = new PermissionsGuard(reflectorFor({}) as never);
    expect(() => guard.canActivate(contextFor(tenantRequest(['tickets.view'])))).toThrow(InternalServerErrorException);
  });

  it('refuses a caller who does not hold the declared permission, and says which one', () => {
    const guard = new PermissionsGuard(reflectorFor({ required: ['tickets.delete'] }) as never);
    try {
      guard.canActivate(contextFor(tenantRequest(['tickets.view'])));
      throw new Error('the guard allowed a route the caller has no permission for');
    } catch (caught) {
      expect(caught).toBeInstanceOf(ForbiddenException);
      expect((caught as ForbiddenException).getResponse()).toMatchObject({
        code: 'PERMISSION_DENIED',
        details: { missing: ['tickets.delete'] }
      });
    }
  });

  it('allows a caller who holds every declared permission', () => {
    const guard = new PermissionsGuard(reflectorFor({ required: ['tickets.view', 'tickets.update'] }) as never);
    expect(guard.canActivate(contextFor(tenantRequest(['tickets.view', 'tickets.update'])))).toBe(true);
  });

  it('treats a list of alternatives as one of them being enough', () => {
    const guard = new PermissionsGuard(reflectorFor({ anyOf: ['reports.view', 'reports.view.own'] }) as never);
    expect(guard.canActivate(contextFor(tenantRequest(['reports.view.own'])))).toBe(true);

    const denied = new PermissionsGuard(reflectorFor({ anyOf: ['reports.view', 'reports.view.own'] }) as never);
    expect(() => denied.canActivate(contextFor(tenantRequest(['tickets.view'])))).toThrow(ForbiddenException);
  });

  it('honours a permission removed between two requests on the same guard (PERM-11)', () => {
    const guard = new PermissionsGuard(reflectorFor({ required: ['roles.update'] }) as never);
    const request = tenantRequest(['roles.update']);

    expect(guard.canActivate(contextFor(request))).toBe(true);

    // The role was edited and the key taken away; the next request carries the new set.
    request.tenant.permissions = new Set(['roles.view']);

    expect(() => guard.canActivate(contextFor(request))).toThrow(ForbiddenException);
  });

  it('refuses an organization route with no tenant context at all', () => {
    const guard = new PermissionsGuard(reflectorFor({ required: ['tickets.view'] }) as never);
    expect(() => guard.canActivate(contextFor({}))).toThrow(ForbiddenException);
  });
});
