import type { Prisma } from '@prisma/client';
import type { TenantContext } from '../../database/tenant-context';

/**
 * The ticket data scope (docs/05-permissions.md §3, and Omar's decision of 11 Dec 2026).
 *
 * The permission says whether you may see tickets at all; the scope says which ones:
 *
 * - `tickets.view.all` (owner, admin): every ticket in the organization.
 * - a manager of one or more departments: the tickets of the departments they manage, and
 *   nothing outside them.
 * - everybody else: the tickets assigned to them, plus the unassigned tickets of the departments
 *   they belong to. Never another department's tickets, even with `tickets.view`.
 *
 * It returns a `where` fragment, never a post-fetch filter: filtering after the query would leak
 * the real `total` and make pagination lie.
 */
export function ticketScope(tenant: TenantContext): Prisma.TicketWhereInput | null {
  // A customer's portal session is already narrowed to that one customer by the database
  // policies and the customerId filter; the staff scope has nothing to say about it.
  if (tenant.customerId) return null;
  if (tenant.permissions.has('tickets.view.all')) return null;

  const managed = tenant.managedDepartmentIds ?? [];
  if (managed.length > 0) {
    return { departmentId: { in: managed } };
  }

  const departments = tenant.departmentIds ?? [];
  const own: Prisma.TicketWhereInput = { assignedMembershipId: tenant.membershipId };
  if (departments.length === 0) return own;

  return {
    OR: [own, { assignedMembershipId: null, departmentId: { in: departments } }]
  };
}

/** The scope as an `AND` clause, so it can sit beside the caller's own OR conditions. */
export function ticketScopeAnd(tenant: TenantContext): Prisma.TicketWhereInput {
  const scope = ticketScope(tenant);
  return scope ? { AND: [scope] } : {};
}

/**
 * A `departmentId` filter narrows what the caller can already see; it never decides it. A filter
 * naming a department outside the caller's scope is ignored rather than emptying the list, so
 * asking for another department neither widens nor breaks the scope (see
 * `ticket-scope.e2e-spec.ts`, "cannot be widened by asking for another department").
 */
export function departmentFilter(tenant: TenantContext, departmentId: string | undefined): Prisma.TicketWhereInput {
  if (!departmentId) return {};
  if (ticketScope(tenant) === null) return { departmentId };

  const managed = tenant.managedDepartmentIds ?? [];
  if (managed.length > 0) return managed.includes(departmentId) ? { departmentId } : {};

  const departments = tenant.departmentIds ?? [];
  return departments.includes(departmentId) ? { departmentId } : {};
}
