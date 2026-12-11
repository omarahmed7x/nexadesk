import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { runWithTenant, type TenantContext } from '../src/database/tenant-context';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';
import { UsageNoticesService } from '../src/modules/billing/usage-notices.service';

const password = 'Str0ngPassword!x';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
  user: { id: string; email: string };
}

/**
 * Plan usage notices (docs/06 §3.2). The point of the slice is that a crossing is told once, to
 * the people who can fix it, with the numbers the billing screen shows, and that the same pass
 * run again writes nothing. The three levels are three sentences, so 8 of 5 must not read like
 * 8 of 10.
 */
describe('Plan usage notices (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let notices: UsageNoticesService;
  const sent: MailMessage[] = [];
  let owner: Session;
  let tenant: TenantContext;
  let planKey: string;
  let subscriptionId: string;

  const server = () => app.getHttpServer();
  const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const setCustomers = (limit: number) =>
    prisma.unscoped.subscriptionPlan.update({ where: { key: planKey }, data: { maxCustomers: limit } });
  const check = () => runWithTenant(tenant, () => notices.checkOrganization(tenant));
  // Row-level security is on this table, so every read of it runs in the organization's context.
  const rows = () =>
    runWithTenant(tenant, async () =>
      prisma.scoped.usageNotice.findMany({ where: { organizationId: owner.organization.id }, orderBy: { notifiedAt: 'asc' } })
    );

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ send: async (message: MailMessage) => { sent.push(message); } })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = app.get(PrismaService);
    notices = app.get(UsageNoticesService);

    await prisma.unscoped.subscriptionPlan.updateMany({
      where: { key: { startsWith: 'usage-' }, isActive: true },
      data: { isActive: false }
    });
    planKey = `usage-${stamp}`;
    await prisma.unscoped.subscriptionPlan.create({
      data: {
        key: planKey,
        name: 'Usage test',
        description: 'Room for the usage notice tests.',
        monthlyPrice: '1.00',
        annualPrice: '10.00',
        maxUsers: 10,
        maxCustomers: 10,
        maxTicketsPerMonth: 10,
        storageLimitMb: 100,
        sortOrder: 91
      }
    });

    const email = `usage-owner-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `usage ${stamp}`, fullName: 'Owner', email, password })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    owner = (await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200)).body as Session;
    await request(server()).post('/api/v1/billing/subscribe').set(auth(owner)).send({ planKey, cycle: 'monthly' }).expect(201);

    // The scheduled pass has no user, so the context carries the organization only, exactly like
    // the SLA sweep's.
    tenant = {
      organizationId: owner.organization.id,
      userId: '',
      membershipId: '',
      sessionId: '',
      roleKey: 'system',
      permissions: new Set<string>()
    };
    const subscription = await runWithTenant(tenant, async () =>
      prisma.scoped.subscription.findFirstOrThrow({ where: { organizationId: owner.organization.id }, orderBy: { createdAt: 'desc' } })
    );
    subscriptionId = subscription.id;
  }, 120_000);

  afterAll(async () => {
    await prisma.unscoped.subscriptionPlan.update({ where: { key: planKey }, data: { isActive: false } });
    await app.close();
  });

  it('says nothing while the counters are comfortable', async () => {
    expect(await check()).toEqual([]);
    expect(await rows()).toHaveLength(0);
  });

  it('warns at 80% with the numbers the billing screen shows', async () => {
    for (let n = 1; n <= 8; n += 1) {
      await request(server())
        .post('/api/v1/customers')
        .set(auth(owner))
        .send({ fullName: `Customer ${n}`, email: `usage-customer-${n}-${stamp}@example.test` })
        .expect(201);
    }

    const written = await check();
    expect(written).toEqual([
      expect.objectContaining({ kind: 'customers', level: 'warning', used: 8, limit: 10, percent: 80, recipients: 1, emailed: false })
    ]);

    const [notice] = await rows();
    expect(notice).toMatchObject({ limitKind: 'customers', level: 'warning', used: 8, limit: 10, percent: 80, emailSentAt: null });

    // The owner sees it in the bell, in Arabic, with the plan named in Arabic.
    const bell = await request(server()).get('/api/v1/notifications?limit=10').set(auth(owner)).expect(200);
    const item = (bell.body.items as Array<{ titleKey: string; bodyParams: Record<string, unknown>; readAt: string | null }>)[0];
    expect(item).toMatchObject({ titleKey: 'notifications.usageWarning.customers', readAt: null });
    // A test plan is not one of the four named plans, so the notice falls back to its own name.
    expect(item?.bodyParams).toEqual({ plan: 'Usage test', used: 8, limit: 10, percent: 80 });
    expect(bell.body.unreadCount).toBe(1);
  }, 60_000);

  it('does not say it again on the next pass', async () => {
    expect(await check()).toEqual([]);
    expect(await rows()).toHaveLength(1);
    const bell = await request(server()).get('/api/v1/notifications?limit=10').set(auth(owner)).expect(200);
    expect(bell.body.unreadCount).toBe(1);
  });

  it('moves to the reached sentence at 100%, and sends the email copy', async () => {
    await setCustomers(8);
    const written = await check();
    expect(written).toEqual([expect.objectContaining({ kind: 'customers', level: 'critical', used: 8, limit: 8, percent: 100, emailed: true })]);

    const all = await rows();
    expect(all.map((row) => row.level)).toEqual(['warning', 'critical']);
    expect(all[1]?.emailSentAt).toBeInstanceOf(Date);

    // The registration confirmation also went to this address, so pick the notice by template.
    const mail = sent.filter((message) => message.to === owner.user.email && message.subject.includes('خطة'));
    expect(mail).toHaveLength(1);
    expect(mail[0]?.subject).toContain('وصلت');
    expect(mail[0]?.text).toContain('8 من 8');
  }, 60_000);

  it('says exceeded, not 95%, when usage is past the limit', async () => {
    await setCustomers(5);
    const written = await check();
    expect(written).toEqual([expect.objectContaining({ kind: 'customers', level: 'exceeded', used: 8, limit: 5, percent: 100, emailed: true })]);

    const bell = await request(server()).get('/api/v1/notifications?limit=10').set(auth(owner)).expect(200);
    const keys = (bell.body.items as Array<{ titleKey: string }>).map((item) => item.titleKey);
    expect(keys).toContain('notifications.usageExceeded.customers');
    expect(bell.body.unreadCount).toBe(3);

    const exceeded = (bell.body.items as Array<{ titleKey: string; bodyParams: Record<string, unknown> }>).find(
      (item) => item.titleKey === 'notifications.usageExceeded.customers'
    );
    expect(exceeded?.bodyParams).toEqual({ plan: 'Usage test', used: 8, limit: 5, percent: 100 });
  }, 60_000);

  it('walks organizations in a pass and writes nothing twice', async () => {
    const before = (await rows()).length;
    const pass = await notices.checkPass({});
    expect(pass.organizations).toBeGreaterThan(0);
    expect(pass.truncated).toBe(false);
    expect(pass.nextCursor).toBeNull();
    // The pass covers every organization in the database, so it may report other suites' orgs;
    // what this test pins is that a second pass adds nothing for the one that was just warned.
    expect((await rows()).length).toBe(before);
  }, 60_000);

  it('keeps one organization’s notices away from another', async () => {
    const otherEmail = `usage-other-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `usage other ${stamp}`, fullName: 'Other', email: otherEmail, password })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(otherEmail, '/verify-email') }).expect(200);
    const other = (await request(server()).post('/api/v1/auth/login').send({ email: otherEmail, password }).expect(200)).body as Session;

    const bell = await request(server()).get('/api/v1/notifications?limit=10').set(auth(other)).expect(200);
    expect(bell.body.unreadCount).toBe(0);

    const seen = await runWithTenant(tenant, async () =>
      prisma.scoped.usageNotice.count({ where: { organizationId: owner.organization.id } })
    );
    expect(seen).toBe(3);
    const mine = await rows();
    expect(mine.every((row) => row.organizationId === owner.organization.id)).toBe(true);
    expect(mine[0]?.periodStart.getTime()).toBe(mine[2]?.periodStart.getTime());
  }, 60_000);
});
