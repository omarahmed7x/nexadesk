import { Prisma, type PrismaClient } from '@prisma/client';
import { getTenantContext, TenantContextMissingError } from './tenant-context';
import { isTenantModel } from './tenant-models';

/**
 * Defense layer one: every query on a tenant model is rewritten to carry the organization
 * of the current request, and a query with no tenant context is refused instead of running
 * unscoped (docs/04-security.md §3.2).
 *
 * Defense layer two is PostgreSQL row-level security, which needs the organization in the
 * session variables of the connection running the statement. Because connections are pooled,
 * that is only safe inside a transaction, so each tenant query runs in one with SET LOCAL.
 * When the caller already opened a tenant transaction, the query joins it instead.
 *
 * The extension is intentionally untyped internally: Prisma's generated types cannot express
 * "add organizationId to every where clause", so the rewrite happens on a plain record.
 */
let baseClient: PrismaClient | undefined;

export function bindBaseClient(client: PrismaClient): void {
  baseClient = client;
}

function requireBaseClient(): PrismaClient {
  if (!baseClient) throw new Error('Tenant extension used before the Prisma client was bound');
  return baseClient;
}

type Delegate = Record<string, (args: unknown) => Promise<unknown>>;

function delegateOn(client: unknown, model: string, delegate: string): (args: unknown) => Promise<unknown> {
  const target = (client as Record<string, Delegate | undefined>)[model];
  const call = target?.[delegate];
  if (!call) throw new Error(`No ${delegate} delegate for tenant model ${model}`);
  return call.bind(target);
}

export const tenantExtension = Prisma.defineExtension({
  name: 'nexadesk-tenant-isolation',
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (!isTenantModel(model)) return query(args);

        const context = getTenantContext();
        if (!context) throw new TenantContextMissingError(model, operation);

        const organizationId = context.organizationId;
        const next = { ...(args as Record<string, unknown>) };
        let delegate = operation;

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
          delegate = operation === 'findUnique' ? 'findFirst' : 'findFirstOrThrow';
          next.where = withOrganization(next.where, organizationId);
        } else if ('where' in next || ['findMany', 'count', 'aggregate', 'groupBy'].includes(operation)) {
          next.where = withOrganization(next.where, organizationId);
        }

        if (context.tx) {
          return delegateOn(context.tx, model, delegate)(next);
        }

        const base = requireBaseClient();
        return base.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SELECT set_config('app.organization_id', $1, true)`, organizationId);
          await tx.$executeRawUnsafe(`SELECT set_config('app.user_id', $1, true)`, context.userId);
          await tx.$executeRawUnsafe(`SELECT set_config('app.customer_id', $1, true)`, context.customerId ?? '');
          return delegateOn(tx, model, delegate)(next);
        });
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

/** A write payload must never be able to move a row to another organization. */
function withoutOrganization(value: unknown): unknown {
  if (value === undefined || value === null || typeof value !== 'object') return value;
  const { organizationId: _ignored, ...rest } = value as Record<string, unknown>;
  return rest;
}
