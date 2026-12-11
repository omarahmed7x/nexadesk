import { PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryModule, DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { IS_PUBLIC_KEY } from '../src/common/decorators/public.decorator';
import { ANY_PERMISSIONS_KEY, PERMISSIONS_KEY } from '../src/common/decorators/require-permissions.decorator';

/**
 * The permissions guard refuses a protected route that declares nothing, but only when somebody
 * calls it: a route that ships without a permission is a door until the day it is opened.
 *
 * This suite reads the route metadata itself, so a controller method that forgets
 * `@RequirePermissions` or `@Public` fails here instead of shipping.
 */
describe('every route declares its permissions (e2e)', () => {
  let discovery: DiscoveryService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule, DiscoveryModule] }).compile();
    await moduleRef.init();
    discovery = moduleRef.get(DiscoveryService);
  }, 90_000);

  it('has no route without a permission key or an explicit @Public', () => {
    const reflector = new Reflector();
    const scanner = new MetadataScanner();
    const offenders: string[] = [];
    let routes = 0;

    for (const wrapper of discovery.getControllers()) {
      const { instance, metatype } = wrapper;
      if (!instance || !metatype) continue;
      const prototype = Object.getPrototypeOf(instance) as object;

      for (const methodName of scanner.getAllMethodNames(prototype)) {
        const handler = (prototype as Record<string, unknown>)[methodName];
        if (typeof handler !== 'function') continue;
        // Only methods the framework turned into routes carry a path.
        if (Reflect.getMetadata(PATH_METADATA, handler) === undefined) continue;
        routes += 1;

        const isPublic = reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [handler, metatype]);
        const permissions = reflector.getAllAndOverride<unknown[] | undefined>(PERMISSIONS_KEY, [handler, metatype]);
        // A route may declare one required set, or a set of which at least one must be held.
        const anyOf = reflector.getAllAndOverride<unknown[] | undefined>(ANY_PERMISSIONS_KEY, [handler, metatype]);
        if (!isPublic && permissions === undefined && anyOf === undefined) {
          offenders.push(`${metatype.name}.${methodName}`);
        }
      }
    }

    // A scanner that found nothing would pass this test for the wrong reason.
    expect(routes).toBeGreaterThanOrEqual(60);
    expect(offenders).toEqual([]);
  });

  it('never opens a mutating route to the public', () => {
    const reflector = new Reflector();
    const scanner = new MetadataScanner();
    const offenders: string[] = [];

    for (const wrapper of discovery.getControllers()) {
      const { instance, metatype } = wrapper;
      if (!instance || !metatype) continue;
      const prototype = Object.getPrototypeOf(instance) as object;

      for (const methodName of scanner.getAllMethodNames(prototype)) {
        const handler = (prototype as Record<string, unknown>)[methodName];
        if (typeof handler !== 'function') continue;
        if (Reflect.getMetadata(PATH_METADATA, handler) === undefined) continue;
        const isPublic = reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [handler, metatype]);
        if (!isPublic) continue;
        // Public is for sign-in, sign-up, webhooks and health; not for a write.
        const mutating = /^(create|update|delete|remove|patch|post|put|cancel|suspend|reactivate|revoke|invite)/i.test(
          methodName
        );
        if (mutating) offenders.push(`${metatype.name}.${methodName}`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
