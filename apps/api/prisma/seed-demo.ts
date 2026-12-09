/**
 * Demo data for a review environment: one organization with Arabic and English
 * customers, departments and tickets, so every Phase 3 screen has real rows to show.
 *
 * This is deliberately separate from `seed.ts`, which stays production-safe: the
 * catalogue and the role templates only. Nothing here runs unless it is invoked, and it
 * refuses to run without DEMO_PASSWORD, so a demo login is never a guessed password.
 *
 *   DEMO_PASSWORD='…' pnpm prisma:seed:demo
 */
import { randomBytes, scrypt as scryptCallback } from 'node:crypto';
import { promisify } from 'node:util';
import { PrismaClient } from '@prisma/client';

const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;
const prisma = new PrismaClient();

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, 64);
  return `scrypt$16384$1$1$${salt.toString('base64')}$${derived.toString('base64')}`;
}

const SLUG = 'nile-support';

async function main() {
  const password = process.env.DEMO_PASSWORD;
  if (!password || password.length < 12) {
    console.error('Set DEMO_PASSWORD (at least 12 characters) before running the demo seed.');
    process.exit(1);
  }

  const existing = await prisma.organization.findUnique({ where: { slug: SLUG } });
  if (existing) {
    console.log(`organization ${SLUG} already exists, nothing to do`);
    return;
  }

  const passwordHash = await hashPassword(password);
  const ownerRole = await prisma.role.findFirstOrThrow({ where: { key: 'owner', organizationId: null } });
  const agentRole = await prisma.role.findFirstOrThrow({ where: { key: 'agent', organizationId: null } });

  const organization = await prisma.organization.create({
    data: { name: 'شركة النيل للدعم الفني', slug: SLUG, status: 'active' }
  });

  async function person(email: string, fullName: string, roleId: string, locale: 'ar' | 'en') {
    const user = await prisma.user.create({
      data: { email, fullName, passwordHash, locale, status: 'active', emailVerifiedAt: new Date() }
    });
    await prisma.membership.create({
      data: {
        organizationId: organization.id,
        userId: user.id,
        roleId,
        status: 'active',
        joinedAt: new Date()
      }
    });
    return user;
  }

  const owner = await person('demo.owner@nexadesk.dev', 'منى عبد الرحمن', ownerRole.id, 'ar');
  await person('demo.agent@nexadesk.dev', 'Hala Samir', agentRole.id, 'en');

  const ownerMembership = await prisma.membership.findFirstOrThrow({
    where: { organizationId: organization.id, userId: owner.id }
  });

  const departmentNames = [
    { name: 'الدعم الفني', description: 'الخط الأول للرد على العملاء' },
    { name: 'الفواتير', description: 'الفوترة والمدفوعات' },
    { name: 'Technical Support', description: 'Second line engineering escalations' }
  ];
  const departments = [];
  for (const department of departmentNames) {
    departments.push(
      await prisma.department.create({
        data: {
          organizationId: organization.id,
          name: department.name,
          description: department.description,
          createdByMembershipId: ownerMembership.id
        }
      })
    );
  }

  const categories = [];
  for (const [index, name] of ['استرجاع', 'فاتورة', 'دخول للنظام'].entries()) {
    categories.push(
      await prisma.ticketCategory.create({
        data: { organizationId: organization.id, name, sortOrder: index }
      })
    );
  }

  const customerInputs = [
    { fullName: 'منى عبد الرحمن', email: 'mona@niletextiles.example', phone: '+201001234567', companyName: 'Nile Textiles', type: 'company' as const },
    { fullName: 'Ahmed Farouk', email: 'ahmed@cairobuild.example', phone: '+201112223334', companyName: 'Cairo Build', type: 'company' as const },
    { fullName: 'سارة منصور', email: 'sara@example.com', phone: '+201223334455', type: 'individual' as const },
    { fullName: 'Youssef Kamal', email: 'youssef@deltafoods.example', phone: '+201334445566', companyName: 'Delta Foods', type: 'company' as const }
  ];
  const customers = [];
  for (const customer of customerInputs) {
    customers.push(
      await prisma.customer.create({
        data: { organizationId: organization.id, ...customer, createdByMembershipId: ownerMembership.id }
      })
    );
  }

  await prisma.customerNote.create({
    data: {
      organizationId: organization.id,
      customerId: customers[0]!.id,
      authorMembershipId: ownerMembership.id,
      body: 'عميلة على خطة سنوية، تجديد في مارس.'
    }
  });

  const ticketInputs = [
    {
      subject: 'لم يتم استلام الطلب رقم 4421',
      description: 'العميلة تقول إن الطلب المسجل رقم 4421 لم يصل، وشركة الشحن تؤكد التسليم لمخزن آخر.',
      customer: 0,
      department: 0,
      priority: 'high' as const,
      status: 'open' as const,
      messages: [
        { body: 'تحققنا مع شركة الشحن، الطلب سُلّم لعنوان المخزن القديم. سنعيد الإرسال على العنوان الحالي.', isInternal: false },
        { body: 'العميلة عميلة تعاقدية، والأولوية مرتفعة لأن الطلب متأخر أسبوعًا.', isInternal: true }
      ]
    },
    {
      subject: 'Invoice shows the wrong VAT',
      description: 'The invoice for November charges 14% VAT, but the contract states 5% for the free zone.',
      customer: 1,
      department: 1,
      priority: 'normal' as const,
      status: 'in_progress' as const,
      messages: [{ body: 'We are checking the tax profile on your account and will send a corrected invoice.', isInternal: false }]
    },
    {
      subject: 'Cannot log in to the portal',
      description: 'The password reset email never arrives for sara@example.com.',
      customer: 2,
      department: 2,
      priority: 'urgent' as const,
      status: 'pending' as const,
      messages: [{ body: 'We resent the reset link and confirmed the address is not on a suppression list.', isInternal: false }]
    },
    {
      subject: 'استفسار عن الباقة السنوية',
      description: 'العميل يسأل عن فرق السعر بين الباقة الشهرية والسنوية.',
      customer: 3,
      department: null,
      priority: 'low' as const,
      status: 'resolved' as const,
      messages: [{ body: 'أرسلنا مقارنة الأسعار، والفرق 20% لصالح الباقة السنوية.', isInternal: false }]
    }
  ];

  let counter = 0;
  for (const [index, ticket] of ticketInputs.entries()) {
    counter += 1;
    const created = await prisma.ticket.create({
      data: {
        organizationId: organization.id,
        ticketNumber: `NILE-${counter}`,
        subject: ticket.subject,
        description: ticket.description,
        customerId: customers[ticket.customer]!.id,
        departmentId: ticket.department === null ? null : departments[ticket.department]!.id,
        categoryId: categories[index % categories.length]!.id,
        priority: ticket.priority,
        status: ticket.status,
        createdByMembershipId: ownerMembership.id,
        lastActivityAt: new Date(Date.now() - index * 3_600_000),
        ...(ticket.status === 'resolved' ? { resolvedAt: new Date() } : {})
      }
    });

    for (const message of ticket.messages) {
      await prisma.ticketMessage.create({
        data: {
          organizationId: organization.id,
          ticketId: created.id,
          authorType: 'membership',
          authorMembershipId: ownerMembership.id,
          messageType: message.isInternal ? 'note' : 'reply',
          body: message.body,
          isInternal: message.isInternal
        }
      });
    }

    await prisma.ticketActivity.create({
      data: {
        organizationId: organization.id,
        ticketId: created.id,
        actorMembershipId: ownerMembership.id,
        action: 'created',
        toValue: 'open'
      }
    });
  }

  await prisma.ticketCounter.create({
    data: { organizationId: organization.id, lastNumber: counter }
  });

  console.log(`demo organization ${SLUG} created with ${ticketInputs.length} tickets`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
