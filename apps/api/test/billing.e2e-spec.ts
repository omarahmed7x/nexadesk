import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';
import { PrismaService } from '../src/database/prisma.service';
import { runWithTenant, type TenantContext } from '../src/database/tenant-context';

const password = 'Str0ngPassword!x';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
}

describe('Billing (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const sent: MailMessage[] = [];
  let owner: Session;
  let other: Session;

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
  const tenantOf = (session: Session): TenantContext =>
    ({ organizationId: session.organization.id, userId: '', membershipId: '', sessionId: '', roleKey: 'owner', permissions: new Set<string>() }) as TenantContext;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ send: async (message: MailMessage) => { sent.push(message); } })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = app.get(PrismaService);
    owner = await register('billing-owner');
    other = await register('billing-other');
  }, 90_000);

  afterAll(async () => {
    await app.close();
  });

  it('lists the active plans with their limits', async () => {
    const response = await request(server()).get('/api/v1/billing/plans').set(auth(owner)).expect(200);
    const keys = (response.body as Array<{ key: string }>).map((plan) => plan.key);
    expect(keys).toEqual(['starter', 'growth', 'scale', 'enterprise']);
    const starter = (response.body as Array<{ key: string; monthlyPrice: string; maxUsers: number }>).find((plan) => plan.key === 'starter');
    expect(starter?.monthlyPrice).toBe('19.00');
    expect(starter?.maxUsers).toBe(3);
  });

  it('starts with no subscription', async () => {
    const response = await request(server()).get('/api/v1/billing/subscription').set(auth(owner)).expect(200);
    // Nest serialises a null body as an empty object.
    expect(response.body).toEqual({});
  });

  it('subscribes and issues an open invoice with tax', async () => {
    const response = await request(server()).post('/api/v1/billing/subscribe').set(auth(owner)).send({ planKey: 'starter', cycle: 'monthly' }).expect(201);
    expect(response.body.status).toBe('active');
    expect(response.body.plan.key).toBe('starter');
    expect(response.body.usage.users).toBeGreaterThanOrEqual(1);

    const invoices = await request(server()).get('/api/v1/billing/invoices').set(auth(owner)).expect(200);
    expect(invoices.body).toHaveLength(1);
    expect(invoices.body[0].status).toBe('open');
    expect(invoices.body[0].subtotal).toBe('19.00');
    expect(invoices.body[0].tax).toBe('2.66');
    expect(invoices.body[0].total).toBe('21.66');
  });

  it('reports each limit as a percentage with the 80/95 warning level', async () => {
    const response = await request(server()).get('/api/v1/billing/subscription').set(auth(owner)).expect(200);
    type State = { used: number; limit: number; percent: number; level: string; over: boolean };
    const state = response.body.usageState as { users: State; ticketsThisMonth: State; storageMb: State };
    expect(state.users).toEqual({ used: 1, limit: 3, percent: 33, level: 'ok', over: false });
    expect(state.ticketsThisMonth.limit).toBe(500);
    expect(['ok', 'warning', 'critical']).toContain(state.storageMb.level);
    // The percentage is the same calculation the screen draws, not a second one.
    expect(state.users.percent).toBe(Math.round((state.users.used / state.users.limit) * 100));
  });

  it('refuses a second subscription for the same organization', async () => {
    const response = await request(server()).post('/api/v1/billing/subscribe').set(auth(owner)).send({ planKey: 'growth', cycle: 'monthly' }).expect(409);
    expect(response.body.error.code).toBe('ALREADY_SUBSCRIBED');
  });

  it('upgrades, refuses a move that is not an upgrade, and downgrades', async () => {
    const up = await request(server()).post('/api/v1/billing/upgrade').set(auth(owner)).send({ planKey: 'growth' }).expect(201);
    expect(up.body.plan.key).toBe('growth');
    expect(up.body.limits.maxUsers).toBe(10);

    const wrong = await request(server()).post('/api/v1/billing/upgrade').set(auth(owner)).send({ planKey: 'starter' }).expect(400);
    expect(wrong.body.error.code).toBe('NOT_AN_UPGRADE');

    const down = await request(server()).post('/api/v1/billing/downgrade').set(auth(owner)).send({ planKey: 'starter' }).expect(201);
    expect(down.body.plan.key).toBe('starter');
  });

  it('records a simulated payment once, even when the same key is sent twice', async () => {
    const invoices = await request(server()).get('/api/v1/billing/invoices').set(auth(owner)).expect(200);
    const invoiceId = invoices.body[0].id as string;
    const key = `sim-key-${stamp}`;

    const first = await request(server())
      .post(`/api/v1/billing/invoices/${invoiceId}/simulate-payment`)
      .set(auth(owner))
      .send({ idempotencyKey: key })
      .expect(200);
    expect(first.body.simulated).toBe(true);
    expect(first.body.invoice.status).toBe('paid');
    expect(first.body.message).toContain('No money was charged');

    await request(server()).post(`/api/v1/billing/invoices/${invoiceId}/simulate-payment`).set(auth(owner)).send({ idempotencyKey: key }).expect(200);

    const payments = await runWithTenant(tenantOf(owner), async () =>
      prisma.scoped.paymentTransaction.count({ where: { organizationId: owner.organization.id } })
    );
    expect(payments).toBe(1);
  });

  it('sets a cancellation at the end of the period and keeps the plan until then', async () => {
    const response = await request(server()).post('/api/v1/billing/cancel').set(auth(owner)).send({ atPeriodEnd: true }).expect(200);
    expect(response.body.cancelAtPeriodEnd).toBe(true);
    expect(response.body.status).toBe('active');
    expect(response.body.plan.key).toBe('starter');
  });

  it('never shows one organization the other organization billing', async () => {
    const theirs = await request(server()).get('/api/v1/billing/subscription').set(auth(other)).expect(200);
    expect(theirs.body).toEqual({});
    const invoices = await request(server()).get('/api/v1/billing/invoices').set(auth(other)).expect(200);
    expect(invoices.body).toEqual([]);
  });
});
