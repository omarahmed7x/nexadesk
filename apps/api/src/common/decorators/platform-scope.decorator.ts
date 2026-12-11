import { SetMetadata } from '@nestjs/common';

/**
 * Marks a route as belonging to platform administration.
 *
 * The guard enforces both directions: a platform session may only reach these routes, and a
 * team or portal session may only reach its own. docs/04-security.md ISO-16.
 */
export const PLATFORM_SCOPE_KEY = 'nexadesk:platformScope';
export const PlatformScope = (): MethodDecorator & ClassDecorator => SetMetadata(PLATFORM_SCOPE_KEY, true);
