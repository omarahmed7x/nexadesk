import { Prisma } from '@prisma/client';
import { getTenantContext, TenantContextMissingError } from './tenant-context';
import { isTenantModel, WRITE_OPERATIONS } from './tenant-models';

/**
 * Defense layer one: every query on a tenant model is rewritten to carry the
 * organization of the current request, and a query with no tenant context is refused
 * instead of running unscoped (docs/04-security.md §3.2).
 *
 * The extension is intentionally permissive in its internal typing: Prisma's generated
 * types cannot express "add organizationId to every where clause", so the rewrite is
 * done on a plain record and handed back to the caller's own query function.
 */
export const tenantExtension = Prisma.defineExtension({
  name: 'nexadesk-tenant-isolation',
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (!isTenantModel(model)) return query(args);

        const context = getTenantContext();
        if (!context) throw new TenantContextMissingError(model, operation);

        const next = args as Record<string, unknown>;
        const organizationId = context.organizationId;

        if (operation === 'create') {
          next.data = withOrganization(next.data, organizationId);
        } else if (operation === 'createMany') {
          const data = next.data;
          next.data = Array.isArray(data)
            ? data.map((row) => withOrganization(row, organizationId))
            : withOrganization(data, organizationId);
        } else if (operation === 'upsert') {
          next.create = withOrganization(next.create, organizationId);
          next.where = withOrganization(next.where, organizationId);
          next.update = withoutOrganization(next.update);
        } else if (operation === 'findUnique' || operation === 'findUniqueOrThrow') {
          // findUnique only accepts unique fields, so a tenant filter turns it into a
          // findFirst with the same semantics and the tenant guard applied.
          const delegate = operation === 'findUnique' ? 'findFirst' : 'findFirstOrThrow';
          const client = (this as unknown as Record<string, Record<string, (a: unknown) => unknown> | undefined>)[model];
          const scopedArgs = { ...next, where: withOrganization(next.where, organizationId) };
          const call = client?.[delegate];
          if (!call) throw new Error(`No ${delegate} delegate for tenant model ${model}`);
          return call.call(client, scopedArgs);
        } else if (WRITE_OPERATIONS.has(operation)) {
          next.where = withOrganization(next.where, organizationId);
        } else if ('where' in next || operation === 'findMany' || operation === 'count' || operation === 'aggregate' || operation === 'groupBy') {
          next.where = withOrganization(next.where, organizationId);
        }

        return query(next as typeof args);
      }
    }
  }
});

function withOrganization(value: unknown, organizationId: string): unknown {
  if (value === undefined || value === null) return { organizationId };
  if (Array.isArray(value)) return value.map((row) => withOrganization(row, organizationId));
  if (typeof value !== 'object') return value;
  return { ...(value as Record<string, unknown>), organizationId };
}

/** Nested write payloads must never be allowed to move a row to another organization. */
function withoutOrganization(value: unknown): unknown {
  if (value === undefined || value === null || typeof value !== 'object') return value;
  const { organizationId: _ignored, ...rest } = value as Record<string, unknown>;
  return rest;
}
