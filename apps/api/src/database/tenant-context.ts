import { AsyncLocalStorage } from 'node:async_hooks';
import type { Prisma } from '@prisma/client';

export interface TenantContext {
  organizationId: string;
  /**
   * Set only for a customer's portal session. Every tenant query then runs with
   * app.customer_id in the transaction, and the restrictive policies on tickets,
   * conversations and customers keep the rows to that one customer (D-10).
   */
  customerId?: string;
  userId: string;
  membershipId: string;
  sessionId: string;
  roleKey: string;
  permissions: ReadonlySet<string>;
  /**
   * The departments this member belongs to, and the ones they manage (docs/05 §3). Empty for a
   * session that is not a member (a portal customer) or a platform session.
   */
  departmentIds?: string[];
  managedDepartmentIds?: string[];
  /**
   * The organization's session idle timeout in minutes, null when it has none. The auth guard
   * reads it on every request: the policy belongs to the organization, so it cannot be a constant.
   */
  sessionIdleMinutes?: number | null;
  requestId?: string;
  /** Set when the caller already opened a tenant transaction that queries must join. */
  tx?: Prisma.TransactionClient;
}

export class TenantContextMissingError extends Error {
  constructor(
    readonly model: string,
    readonly operation: string
  ) {
    super(
      `Tenant context is required for ${model}.${operation}. Refusing to run an unscoped query on a tenant table.`
    );
    this.name = 'TenantContextMissingError';
  }
}

const storage = new AsyncLocalStorage<TenantContext>();

export function runWithTenant<T>(context: TenantContext, callback: () => T): T {
  return storage.run(context, callback);
}

export function getTenantContext(): TenantContext | undefined {
  return storage.getStore();
}

export function requireTenantContext(model = 'unknown', operation = 'unknown'): TenantContext {
  const context = storage.getStore();
  if (!context) throw new TenantContextMissingError(model, operation);
  return context;
}
