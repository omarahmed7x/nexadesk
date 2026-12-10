import { SetMetadata } from '@nestjs/common';

/**
 * Marks a route as belonging to the customer portal.
 *
 * The guard enforces both directions: a portal session may only reach portal routes, and a team
 * session may only reach team routes. A hidden button is never the reason something is refused.
 */
export const PORTAL_SCOPE_KEY = 'nexadesk:portalScope';
export const PortalScope = (): MethodDecorator & ClassDecorator => SetMetadata(PORTAL_SCOPE_KEY, true);
