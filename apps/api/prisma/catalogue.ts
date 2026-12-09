import { TENANT_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '@nexadesk/shared';

export const PERMISSION_CATALOGUE = TENANT_PERMISSIONS.map((key) => {
  const [resource = key, ...rest] = key.split('.');
  return { key, resource, action: rest.join('.'), description: null };
});

export const SYSTEM_ROLE_GRANTS: Record<string, readonly string[]> = SYSTEM_ROLE_PERMISSIONS;
