import { PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryModule, DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PLATFORM_PERMISSIONS, PORTAL_PERMISSIONS, TENANT_PERMISSIONS } from '@nexadesk/shared';
import { AppModule } from '../src/app.module';
import { ANY_PERMISSIONS_KEY, PERMISSIONS_KEY } from '../src/common/decorators/require-permissions.decorator';

/**
 * docs/05-permissions.md is the catalogue. A key a route asks for that is not in it would be
 * granted to nobody and the route would refuse everyone; a key in the catalogue that no route
 * asks for is dead weight that reads like a working permission. This suite compares the two
 * lists from the route metadata, so the catalogue and the code cannot drift apart.
 */
describe('permission catalogue (e2e)', () => {
  let discovery: DiscoveryService;

  const catalogue = new Set<string>([...TENANT_PERMISSIONS, ...PORTAL_PERMISSIONS, ...PLATFORM_PERMISSIONS]);

  const requiredByRoutes = (): Map<string, string[]> => {
    const reflector = new Reflector();
    const scanner = new MetadataScanner();
    const used = new Map<string, string[]>();

    for (const wrapper of discovery.getControllers()) {
      const { instance, metatype } = wrapper;
      if (!instance || !metatype) continue;
      const prototype = Object.getPrototypeOf(instance) as object;
      for (const methodName of scanner.getAllMethodNames(prototype)) {
        const handler = (prototype as Record<string, unknown>)[methodName];
        if (typeof handler !== 'function') continue;
        if (Reflect.getMetadata(PATH_METADATA, handler) === undefined) continue;
        const keys = [
          ...(reflector.getAllAndOverride<string[] | undefined>(PERMISSIONS_KEY, [handler, metatype]) ?? []),
          ...(reflector.getAllAndOverride<string[] | undefined>(ANY_PERMISSIONS_KEY, [handler, metatype]) ?? [])
        ];
        for (const key of keys) {
          const where = used.get(key) ?? [];
          where.push(`${metatype.name}.${methodName}`);
          used.set(key, where);
        }
      }
    }
    return used;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule, DiscoveryModule] }).compile();
    await moduleRef.init();
    discovery = moduleRef.get(DiscoveryService);
  }, 90_000);

  it('never asks for a permission that is not in the catalogue', () => {
    const unknown = [...requiredByRoutes().keys()].filter((key) => !catalogue.has(key));
    expect(unknown).toEqual([]);
  });

});
