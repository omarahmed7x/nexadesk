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


  // The plans a company can pick from (docs/03-database.md §4.9). These are platform rows, not
  // demo data: every organization's subscription points at one of them.
  const PLANS = [
    { key: 'starter', name: 'Starter', nameAr: 'المبتدئ', description: 'Small teams getting their first shared inbox.', monthlyPrice: '19.00', annualPrice: '190.00', maxUsers: 3, maxCustomers: 500, maxTicketsPerMonth: 500, storageLimitMb: 1024, sortOrder: 1 },
    { key: 'growth', name: 'Growth', nameAr: 'النمو', description: 'A support team with SLA targets and a knowledge base.', monthlyPrice: '49.00', annualPrice: '490.00', maxUsers: 10, maxCustomers: 5000, maxTicketsPerMonth: 5000, storageLimitMb: 10240, sortOrder: 2 },
    { key: 'scale', name: 'Scale', nameAr: 'التوسع', description: 'Several departments, reports and higher limits.', monthlyPrice: '99.00', annualPrice: '990.00', maxUsers: 30, maxCustomers: 50000, maxTicketsPerMonth: 25000, storageLimitMb: 51200, sortOrder: 3 },
    { key: 'enterprise', name: 'Enterprise', nameAr: 'المؤسسات', description: 'Large operations with the highest limits.', monthlyPrice: '199.00', annualPrice: '1990.00', maxUsers: 100, maxCustomers: 500000, maxTicketsPerMonth: 100000, storageLimitMb: 204800, sortOrder: 4 }
  ] as const;

  for (const plan of PLANS) {
    const row = await prisma.subscriptionPlan.upsert({
      where: { key: plan.key },
      update: {
        name: plan.name,
        description: plan.description,
        monthlyPrice: plan.monthlyPrice,
        annualPrice: plan.annualPrice,
        maxUsers: plan.maxUsers,
        maxCustomers: plan.maxCustomers,
        maxTicketsPerMonth: plan.maxTicketsPerMonth,
        storageLimitMb: plan.storageLimitMb,
        sortOrder: plan.sortOrder
      },
      create: {
        key: plan.key,
        name: plan.name,
        description: plan.description,
        monthlyPrice: plan.monthlyPrice,
        annualPrice: plan.annualPrice,
        maxUsers: plan.maxUsers,
        maxCustomers: plan.maxCustomers,
        maxTicketsPerMonth: plan.maxTicketsPerMonth,
        storageLimitMb: plan.storageLimitMb,
        sortOrder: plan.sortOrder
      }
    });
    for (const [featureKey, isEnabled] of [['sla', true], ['knowledge_base', plan.sortOrder >= 2], ['reports', plan.sortOrder >= 2], ['api_access', plan.sortOrder >= 3], ['sso', plan.sortOrder >= 4]] as const) {
      await prisma.planFeature.upsert({
        where: { planId_featureKey: { planId: row.id, featureKey } },
        update: { isEnabled },
        create: { planId: row.id, featureKey, isEnabled }
      });
    }
    console.log(`plan ${plan.key}: limits ${plan.maxUsers} users / ${plan.maxCustomers} customers / ${plan.maxTicketsPerMonth} tickets`);
  }

  console.log('seed complete');
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
