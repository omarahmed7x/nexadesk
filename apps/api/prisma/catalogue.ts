import { PORTAL_PERMISSIONS, TENANT_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '@nexadesk/shared';

/** Team and portal keys live in one catalogue; the guard decides which kind a route needs. */
export const ALL_PERMISSIONS = [...TENANT_PERMISSIONS, ...PORTAL_PERMISSIONS];

export const PERMISSION_CATALOGUE = ALL_PERMISSIONS.map((key) => {
  const [resource = key, ...rest] = key.split('.');
  return { key, resource, action: rest.join('.'), description: null };
});

export const SYSTEM_ROLE_GRANTS: Record<string, readonly string[]> = SYSTEM_ROLE_PERMISSIONS;
