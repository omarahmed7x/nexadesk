import { getTenantContext, requireTenantContext, runWithTenant, TenantContextMissingError } from './tenant-context';

const context = {
  organizationId: 'org-a',
  userId: 'user-a',
  membershipId: 'membership-a',
  sessionId: 'session-a',
  roleKey: 'owner',
  permissions: new Set(['users.view'])
};

describe('tenant context', () => {
  it('is absent outside a request', () => {
    expect(getTenantContext()).toBeUndefined();
    expect(() => requireTenantContext('Membership', 'findMany')).toThrow(TenantContextMissingError);
  });

  it('is available inside the callback and gone after it', () => {
    const seen = runWithTenant(context, () => requireTenantContext().organizationId);
    expect(seen).toBe('org-a');
    expect(getTenantContext()).toBeUndefined();
  });

  it('does not leak between concurrent async flows', async () => {
    const [first, second] = await Promise.all([
      runWithTenant(context, async () => {
        await new Promise((resolve) => setTimeout(resolve, 15));
        return requireTenantContext().organizationId;
      }),
      runWithTenant({ ...context, organizationId: 'org-b' }, async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return requireTenantContext().organizationId;
      })
    ]);

    expect([first, second]).toEqual(['org-a', 'org-b']);
  });
});
