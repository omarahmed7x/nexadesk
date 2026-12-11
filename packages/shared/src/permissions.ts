/**
 * Permission catalogue — mirrors docs/05-permissions.md §2.
 * Phase 1 ships the catalogue only; guards and the role matrix land in Phase 2.
 */
export const TENANT_PERMISSIONS = [
  'users.view', 'users.create', 'users.update', 'users.deactivate', 'users.invite',
  'users.role.assign', 'users.department.assign', 'users.activity.view', 'memberships.view',
  'roles.view', 'roles.create', 'roles.update', 'roles.delete', 'permissions.view',
  'departments.view', 'departments.create', 'departments.update', 'departments.delete', 'departments.members.manage',
  'customers.view', 'customers.create', 'customers.update', 'customers.deactivate', 'customers.export',
  'customers.note.create', 'customers.note.view',
  'tickets.view', 'tickets.view.all', 'tickets.create', 'tickets.update', 'tickets.assign',
  'tickets.assign.self', 'tickets.transfer', 'tickets.reply', 'tickets.note.internal',
  'tickets.attachment.upload', 'tickets.resolve', 'tickets.close', 'tickets.reopen', 'tickets.delete',
  'tickets.export', 'tickets.filters.save', 'tickets.bulk',
  'conversations.view', 'conversations.create', 'conversations.assign', 'conversations.close',
  'knowledge.view', 'knowledge.create', 'knowledge.update', 'knowledge.publish', 'knowledge.delete', 'knowledge.feedback',
  'sla.view', 'sla.manage',
  'reports.view', 'reports.view.own', 'reports.export',
  'billing.view', 'billing.manage',
  'settings.view', 'settings.manage', 'settings.security',
  'audit_logs.view', 'files.upload', 'files.delete'
] as const;

export type TenantPermission = (typeof TENANT_PERMISSIONS)[number];

export const PORTAL_PERMISSIONS = [
  'portal.tickets.create', 'portal.tickets.view.own', 'portal.tickets.reply',
  'portal.conversations.view.own', 'portal.knowledge.view', 'portal.csat.submit', 'portal.profile.manage'
] as const;

export type PortalPermission = (typeof PORTAL_PERMISSIONS)[number];

/** A key a route may require: team, portal or platform. The session scope decides which kind applies. */
export type AnyPermission = TenantPermission | PortalPermission | PlatformPermission;

export const PLATFORM_PERMISSIONS = [
  'platform.organizations.view', 'platform.organizations.manage', 'platform.plans.manage',
  'platform.settings.manage', 'platform.audit.view', 'platform.metrics.view'
] as const;

export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

/** Default grants for the five system roles (owner/admin/manager/agent/customer). Customer uses portal.* only. */
export const SYSTEM_ROLE_PERMISSIONS: Record<string, readonly string[]> = {
  owner: TENANT_PERMISSIONS,
  admin: TENANT_PERMISSIONS.filter((p) => p !== 'tickets.delete' && p !== 'billing.manage'),
  manager: [
    'users.view', 'users.department.assign', 'users.activity.view', 'memberships.view',
    'roles.view', 'departments.view', 'departments.update', 'departments.members.manage',
    'customers.view', 'customers.create', 'customers.update', 'customers.export',
    'customers.note.create', 'customers.note.view',
    // No `tickets.view.all`: a manager sees the departments they manage (docs/05 §3), so the
    // scope decides, not the permission. Only owner and admin hold the organization-wide view.
    'tickets.view', 'tickets.create', 'tickets.update', 'tickets.assign',
    'tickets.transfer', 'tickets.reply', 'tickets.note.internal', 'tickets.attachment.upload',
    'tickets.resolve', 'tickets.close', 'tickets.reopen', 'tickets.export', 'tickets.filters.save', 'tickets.bulk',
    'conversations.view', 'conversations.create', 'conversations.assign', 'conversations.close',
    'knowledge.view', 'knowledge.create', 'knowledge.update', 'knowledge.publish', 'knowledge.feedback',
    'sla.view', 'reports.view', 'reports.export', 'settings.view', 'files.upload', 'files.delete'
  ],
  agent: [
    'memberships.view', 'departments.view',
    'customers.view', 'customers.create', 'customers.update', 'customers.note.create', 'customers.note.view',
    'tickets.view', 'tickets.create', 'tickets.update', 'tickets.assign.self', 'tickets.reply',
    'tickets.note.internal', 'tickets.attachment.upload', 'tickets.resolve', 'tickets.reopen', 'tickets.filters.save',
    'conversations.view', 'conversations.create', 'conversations.close',
    'knowledge.view', 'knowledge.feedback', 'sla.view', 'reports.view.own', 'files.upload'
  ],
  // Not a team role: it belongs to a customer's portal account and is never assigned to a
  // membership (D-10). Kept in the same table so one mechanism grants both kinds of account.
  portal_customer: PORTAL_PERMISSIONS
};
