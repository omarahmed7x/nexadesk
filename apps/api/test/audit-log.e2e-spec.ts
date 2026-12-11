import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const password = 'Str0ngPassword!x';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
}

interface AuditRow {
  action: string;
  entityType: string;
  entityId: string | null;
  actorName: string | null;
  actorType: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

/**
 * docs/04-security.md T-20 and ISO-11: the trail records who changed what, one organization
 * cannot read another's trail, and the entries come back through a permission of their own.
 */
describe('audit log (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let ownerA: Session;
  let ownerB: Session;

  const server = () => app.getHttpServer();
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });

  async function register(name: string, email: string): Promise<Session> {
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: name, fullName: 'Owner', email, password })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    return (await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200)).body as Session;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({
        send: async (message: MailMessage) => {
          sent.push(message);
        }
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();

    ownerA = await register(`Audit A ${stamp}`, `audit-a-${stamp}@example.test`);
    ownerB = await register(`Audit B ${stamp}`, `audit-b-${stamp}@example.test`);
  }, 90_000);

  afterAll(async () => {
    await app.close();
  });

  it('records the customer and the ticket status change, newest first', async () => {
    const customer = await request(server())
      .post('/api/v1/customers')
      .set(auth(ownerA))
      .send({ fullName: 'Audit Customer', email: `audit-customer-${stamp}@example.test` })
      .expect(201);
    const ticket = await request(server())
      .post('/api/v1/tickets')
      .set(auth(ownerA))
      .send({ subject: 'Audit trail', description: 'It must be recorded.', customerId: customer.body.id })
      .expect(201);

    await request(server())
      .patch(`/api/v1/tickets/${ticket.body.id}/status`)
      .set(auth(ownerA))
      .send({ status: 'in_progress', version: ticket.body.version })
      .expect(200);

    const log = await request(server()).get('/api/v1/audit-logs').set(auth(ownerA)).expect(200);
    const rows = (log.body as { items: AuditRow[] }).items;
    expect(rows.length).toBeGreaterThanOrEqual(2);
    // Newest first: the status change is the last thing that happened.
    expect(rows[0]?.action).toBe('ticket.status_changed');
    expect(rows[0]?.entityType).toBe('ticket');
    expect(rows[0]?.entityId).toBe(ticket.body.id as string);
    expect(rows[0]?.before).toEqual({ status: 'open' });
    expect(rows[0]?.after).toEqual({ status: 'in_progress' });
    expect(rows[0]?.actorName).toBe('Owner');
    expect(rows.some((row) => row.action === 'customer.created')).toBe(true);
  });

  it('filters by action and offers only the actions that exist here', async () => {
    const filtered = await request(server())
      .get('/api/v1/audit-logs?action=customer.created')
      .set(auth(ownerA))
      .expect(200);
    const rows = (filtered.body as { items: AuditRow[] }).items;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.action === 'customer.created')).toBe(true);

    const actions = await request(server()).get('/api/v1/audit-logs/actions').set(auth(ownerA)).expect(200);
    const list = actions.body as string[];
    expect(list).toContain('ticket.status_changed');
    expect(list).toContain('customer.created');
  });

  it('records the priority change with both values', async () => {
    const customer = await request(server())
      .post('/api/v1/customers')
      .set(auth(ownerA))
      .send({ fullName: 'Priority Audit', email: `priority-audit-${stamp}@example.test` })
      .expect(201);
    const ticket = await request(server())
      .post('/api/v1/tickets')
      .set(auth(ownerA))
      .send({ subject: 'Audit the priority', description: 'Recorded too.', customerId: customer.body.id })
      .expect(201);
    await request(server())
      .patch(`/api/v1/tickets/${ticket.body.id}/priority`)
      .set(auth(ownerA))
      .send({ priority: 'high', version: ticket.body.version })
      .expect(200);

    const filtered = await request(server())
      .get('/api/v1/audit-logs?action=ticket.priority_changed')
      .set(auth(ownerA))
      .expect(200);
    const row = (filtered.body as { items: AuditRow[] }).items[0];
    expect(row?.before).toEqual({ priority: 'normal' });
    expect(row?.after).toEqual({ priority: 'high' });
  });

  it('never shows one organization the other organization trail', async () => {
    const logB = await request(server()).get('/api/v1/audit-logs').set(auth(ownerB)).expect(200);
    const rowsB = (logB.body as { items: AuditRow[] }).items;
    // B has its own signup trail at most; nothing from A's tickets or customers.
    expect(rowsB.some((row) => row.entityType === 'ticket' || row.entityType === 'customer')).toBe(false);

    const actionsB = await request(server()).get('/api/v1/audit-logs/actions').set(auth(ownerB)).expect(200);
    expect(actionsB.body as string[]).not.toContain('ticket.status_changed');
  });

  it('records the subscription lifecycle, not only tickets and customers', async () => {
    await request(server())
      .post('/api/v1/billing/subscribe')
      .set(auth(ownerB))
      .send({ planKey: 'starter', cycle: 'monthly' })
      .expect(201);
    await request(server()).post('/api/v1/billing/upgrade').set(auth(ownerB)).send({ planKey: 'growth' }).expect(201);
    await request(server()).post('/api/v1/billing/downgrade').set(auth(ownerB)).send({ planKey: 'starter' }).expect(201);
    await request(server()).post('/api/v1/billing/cancel').set(auth(ownerB)).send({ atPeriodEnd: true }).expect(200);

    const log = await request(server())
      .get('/api/v1/audit-logs?entityType=subscription')
      .set(auth(ownerB))
      .expect(200);
    const rows = (log.body as { items: AuditRow[] }).items;
    const actions = rows.map((row) => row.action);
    expect(actions).toEqual([
      'subscription.cancel_scheduled',
      'subscription.downgraded',
      'subscription.upgraded',
      'subscription.started'
    ]);
    expect(rows[0]?.after).toMatchObject({ cancelAtPeriodEnd: true });
    expect(rows[1]?.before).toEqual({ plan: 'growth' });
    expect(rows[1]?.after).toEqual({ plan: 'starter' });
    expect(rows[2]?.before).toEqual({ plan: 'starter' });
    expect(rows[2]?.after).toEqual({ plan: 'growth' });
    expect(rows[3]?.after).toEqual({ plan: 'starter', cycle: 'monthly' });
    expect(rows.every((row) => row.entityType === 'subscription' && row.entityId !== null)).toBe(true);
  });

  it('needs a session', async () => {
    await request(server()).get('/api/v1/audit-logs').expect(401);
  });
});
