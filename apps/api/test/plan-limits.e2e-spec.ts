import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';
import { PrismaService } from '../src/database/prisma.service';

const password = 'Str0ngPassword!x';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
}

/**
 * The limits are shown on the billing screen as usage against limits, so they have to refuse a
 * write that would cross them. These tests subscribe an organization to a plan with tiny limits
 * and check every gated path, plus the deliberate exception: an organization with no
 * subscription is not gated.
 */
describe('Plan limits (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const sent: MailMessage[] = [];
  let limited: Session;
  let free: Session;
  let planKey: string;
  let limitedCustomerId: string;
  let limitedTicketId: string;

  const server = () => app.getHttpServer();
  const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const register = async (label: string): Promise<Session> => {
    const email = `${label}-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `${label} ${stamp}`, fullName: 'Owner', email, password })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    return (await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200)).body as Session;
  };
  const customer = (session: Session, n: number) =>
    request(server())
      .post('/api/v1/customers')
      .set(auth(session))
      .send({ fullName: `Customer ${n}`, email: `customer-${n}-${stamp}@example.test` });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ send: async (message: MailMessage) => { sent.push(message); } })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = app.get(PrismaService);

    // A plan of its own, so the test never edits the real plans other suites read. Any plan a
    // crashed earlier run left behind is retired first: an active test plan would show up in the
    // plan list other suites assert on.
    await prisma.unscoped.subscriptionPlan.updateMany({
      where: { key: { startsWith: 'limits-' }, isActive: true },
      data: { isActive: false }
    });
    planKey = `limits-${stamp}`;
    await prisma.unscoped.subscriptionPlan.create({
      data: {
        key: planKey,
        name: 'Limits test',
        description: 'Tiny limits for the entitlement tests.',
        monthlyPrice: '1.00',
        annualPrice: '10.00',
        maxUsers: 2,
        maxCustomers: 2,
        maxTicketsPerMonth: 2,
        storageLimitMb: 1,
        sortOrder: 90
      }
    });

    limited = await register('limits-owner');
    await request(server()).post('/api/v1/billing/subscribe').set(auth(limited)).send({ planKey, cycle: 'monthly' }).expect(201);
    free = await register('limits-free');
  }, 120_000);

  afterAll(async () => {
    // The plan cannot be deleted while a subscription points at it (RESTRICT, by design), so the
    // test retires it instead: inactive plans disappear from the list and cannot be subscribed to.
    await prisma.unscoped.subscriptionPlan.update({ where: { key: planKey }, data: { isActive: false } });
    await app.close();
  });

  it('refuses a customer past the plan limit and names the plan', async () => {
    const first = await customer(limited, 1).expect(201);
    limitedCustomerId = first.body.id as string;
    await customer(limited, 2).expect(201);
    const refused = await customer(limited, 3).expect(403);
    expect(refused.body.error.code).toBe('PLAN_LIMIT_REACHED');
    expect(refused.body.error.details).toEqual({ kind: 'customers', used: 2, limit: 2, plan: planKey });
    expect(refused.body.error.message).toContain(planKey);
  });

  it('refuses a ticket past the monthly allowance', async () => {
    for (const n of [1, 2]) {
      const created = await request(server())
        .post('/api/v1/tickets')
        .set(auth(limited))
        .send({ subject: `Limited ticket ${n}`, description: 'Counting against the plan.', customerId: limitedCustomerId })
        .expect(201);
      limitedTicketId = created.body.id as string;
    }
    const refused = await request(server())
      .post('/api/v1/tickets')
      .set(auth(limited))
      .send({ subject: 'Limited ticket 3', description: 'This one must be refused.', customerId: limitedCustomerId })
      .expect(403);
    expect(refused.body.error.code).toBe('PLAN_LIMIT_REACHED');
    expect(refused.body.error.details.kind).toBe('tickets');
  });

  it('counts an outstanding invitation as a taken seat', async () => {
    const roles = await request(server()).get('/api/v1/roles').set(auth(limited)).expect(200);
    const agentRole = (roles.body as Array<{ id: string; key: string }>).find((role) => role.key === 'agent');
    const invite = () =>
      request(server())
        .post('/api/v1/invitations')
        .set(auth(limited))
        .send({ email: `invitee-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@example.test`, roleId: agentRole?.id });

    // The owner already takes one of the two seats, so exactly one invitation fits.
    await invite().expect(201);
    const refused = await invite().expect(403);
    expect(refused.body.error.code).toBe('PLAN_LIMIT_REACHED');
    expect(refused.body.error.details.kind).toBe('users');
  });

  it('refuses an upload that does not fit the storage limit', async () => {
    // The plan allows 1 MB; a 2 MB body has to be refused before it is stored.
    const big = Buffer.alloc(2 * 1024 * 1024, 'a');
    const refused = await request(server())
      .post(`/api/v1/tickets/${limitedTicketId}/attachments`)
      .set(auth(limited))
      .attach('file', big, { filename: 'too-big.txt', contentType: 'text/plain' })
      .expect(403);
    expect(refused.body.error.code).toBe('PLAN_LIMIT_REACHED');
    expect(refused.body.error.details.kind).toBe('storage');

    // A small one still fits.
    await request(server())
      .post(`/api/v1/tickets/${limitedTicketId}/attachments`)
      .set(auth(limited))
      .attach('file', Buffer.from('hello'), { filename: 'small.txt', contentType: 'text/plain' })
      .expect(201);
  });

  it('does not gate an organization that has no subscription', async () => {
    for (const n of [1, 2, 3, 4]) {
      await customer(free, n).expect(201);
    }
    const customers = await request(server()).get('/api/v1/customers').set(auth(free)).expect(200);
    expect((customers.body.items as unknown[]).length).toBeGreaterThanOrEqual(4);
  });
});
