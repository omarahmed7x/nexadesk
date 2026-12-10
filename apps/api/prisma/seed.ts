/**
 * Phase 1 seed: platform settings, the permission catalogue and the five system
 * role templates. No users and no tickets yet — those belong to Phase 2/3, and
 * inventing demo people here would break the "no dummy data" rule.
 */
import { PrismaClient } from '@prisma/client';
import { PERMISSION_CATALOGUE, SYSTEM_ROLE_GRANTS } from './catalogue';

const prisma = new PrismaClient();

async function main() {
  await prisma.platformSettings.upsert({
    where: { singleton: true },
    update: {},
    create: { defaultLocale: 'ar', defaultTheme: 'system' }
  });

  for (const permission of PERMISSION_CATALOGUE) {
    await prisma.permission.upsert({
      where: { key: permission.key },
      update: { resource: permission.resource, action: permission.action },
      create: permission
    });
  }

  for (const [roleKey, grants] of Object.entries(SYSTEM_ROLE_GRANTS)) {
    // System role templates live with organization_id = NULL; uniqueness for that
    // case is enforced by a partial unique index created in the init migration.
    let role = await prisma.role.findFirst({ where: { key: roleKey, organizationId: null } });
    role ??= await prisma.role.create({
      data: { key: roleKey, name: roleKey, isSystem: true, isEditable: false }
    });

    const permissions = await prisma.permission.findMany({ where: { key: { in: [...grants] } } });
    for (const permission of permissions) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: permission.id } },
        update: {},
        create: { roleId: role.id, permissionId: permission.id }
      });
    }
    console.log(`role ${roleKey}: ${permissions.length} permissions`);
  }

  // Existing organizations were created before the portal role template existed, so each one gets
  // its copy here. Idempotent: an organization that already has it is left alone.
  const portalTemplate = await prisma.role.findFirst({ where: { key: 'portal_customer', organizationId: null } });
  if (portalTemplate) {
    const portalGrants = await prisma.rolePermission.findMany({ where: { roleId: portalTemplate.id } });
    const organizations = await prisma.organization.findMany({ select: { id: true } });
    for (const organization of organizations) {
      const existing = await prisma.role.findFirst({
        where: { organizationId: organization.id, key: 'portal_customer' }
      });
      const role =
        existing ??
        (await prisma.role.create({
          data: {
            organizationId: organization.id,
            key: 'portal_customer',
            name: 'Portal customer',
            description: 'The permissions a customer has inside the portal',
            isSystem: true,
            isEditable: false
          }
        }));
      for (const grant of portalGrants) {
        await prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId: grant.permissionId } },
          update: {},
          create: { roleId: role.id, permissionId: grant.permissionId }
        });
      }
    }
    console.log(`portal_customer role ensured for ${organizations.length} organization(s)`);
  }

  console.log('seed complete');
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
