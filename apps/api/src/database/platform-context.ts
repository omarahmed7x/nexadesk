/**
 * The context a platform (super admin) session runs under. There is no organization: the
 * whole point of the scope is to reach across tenants, so nothing here narrows a query.
 * docs/04-security.md T-21 and ISO-16: the two scopes never mix.
 */
export interface PlatformContext {
  userId: string;
  sessionId: string;
  permissions: ReadonlySet<string>;
  requestId?: string;
}
