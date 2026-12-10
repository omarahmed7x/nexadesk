import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedRequest } from '../../../common/decorators/current-user.decorator';
import { PORTAL_SCOPE_KEY } from '../../../common/decorators/portal-scope.decorator';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';
import { AccessContextService } from '../access-context.service';
import { SessionService } from '../session.service';

export const ACCESS_COOKIE = 'nexadesk_at';
/** The customer portal keeps its own cookie so the two sessions can live in one browser. */
export const PORTAL_ACCESS_COOKIE = 'nexadesk_pat';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: AccessContextService,
    private readonly sessions: SessionService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass()
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const isPortalRoute = this.reflector.getAllAndOverride<boolean>(PORTAL_SCOPE_KEY, [
      context.getHandler(),
      context.getClass()
    ]);
    const token = this.extractToken(request, isPortalRoute);
    if (!token) throw new UnauthorizedException({ code: 'AUTH_REQUIRED', message: 'Sign in to continue' });

    const tenant = await this.access.resolve(token);

    // A customer's portal session and a team session are not interchangeable: each is refused
    // on the other kind of route, whatever the token says about permissions.
    if (tenant.customerId && !isPortalRoute) {
      throw new ForbiddenException({ code: 'PORTAL_SESSION_ON_TEAM_ROUTE', message: 'This session can only use the customer portal' });
    }
    if (!tenant.customerId && isPortalRoute) {
      throw new ForbiddenException({ code: 'TEAM_SESSION_ON_PORTAL_ROUTE', message: 'This session is not a portal session' });
    }

    const headerOrg = request.headers['x-organization-id'];
    if (typeof headerOrg === 'string' && headerOrg && headerOrg !== tenant.organizationId) {
      // A token for one organization can never be pointed at another by a header.
      throw new ForbiddenException({ code: 'ORGANIZATION_MISMATCH', message: 'Wrong organization for this session' });
    }

    tenant.requestId = request.requestId;
    request.tenant = tenant;
    await this.sessions.touch(tenant.sessionId, tenant.userId);
    return true;
  }

  private extractToken(request: AuthenticatedRequest, isPortalRoute: boolean): string | undefined {
    const header = request.headers.authorization;
    if (typeof header === 'string' && header.toLowerCase().startsWith('bearer ')) {
      return header.slice(7).trim();
    }
    // One browser can hold both a team session and a portal session, so each kind of route
    // reads its own cookie first and only falls back to the other when that one is missing.
    const cookies = (request as unknown as { cookies?: Record<string, string> }).cookies;
    return isPortalRoute
      ? cookies?.[PORTAL_ACCESS_COOKIE] ?? cookies?.[ACCESS_COOKIE]
      : cookies?.[ACCESS_COOKIE] ?? cookies?.[PORTAL_ACCESS_COOKIE];
  }
}
