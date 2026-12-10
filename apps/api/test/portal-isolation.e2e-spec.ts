import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';
import { PrismaService } from '../src/database/prisma.service';

const ownerPassword = 'Str0ngPassword!x';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
}

/**
 * Portal isolation, layer two (D-10): even if application code forgets a filter, a customer
 * session may only read its own rows. The policies are RESTRICTIVE, so they narrow the tenant
 * policy instead of widening it.
 */
describe('portal isolation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const sent: MailMessage[] = [];
  let owner: Session;
  let customerA: string;
  let customerB: string;
  let ticketA: string;
  let ticketB: string;

  const server = () => app.getHttpServer();
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };

  /** Runs one query the way a portal request would: tenant set, customer set. */
  async function asCustomer<T>(customerId: string | null, query: string): Promise<T> {
    return prisma.unscoped.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SELECT set_config('app.organization_id', $1, true)`, owner.organization.id);
      await tx.$executeRawUnsafe(`SELECT set_config('app.customer_id', $1, true)`, customerId ?? '');
      return tx.$queryRawUnsafe(query) as Promise<T>;
    });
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
    prisma = app.get(PrismaService);

    const email = `portal-owner-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `Portal ${stamp}`, fullName: 'Owner', email, password: ownerPassword })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    owner = (await request(server()).post('/api/v1/auth/login').send({ email, password: ownerPassword }).expect(200)).body as Session;

    const a = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ fullName: 'Portal Customer A', email: `portal-a-${stamp}@example.test` })
      .expect(201);
    const b = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ fullName: 'Portal Customer B', email: `portal-b-${stamp}@example.test` })
      .expect(201);
    customerA = a.body.id;
    customerB = b.body.id;

    const ta = await request(server())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ subject: 'Customer A ticket', description: 'A cannot log in.', customerId: customerA })
      .expect(201);
    const tb = await request(server())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ subject: 'Customer B ticket', description: 'B cannot log in.', customerId: customerB })
      .expect(201);
    ticketA = ta.body.id;
    ticketB = tb.body.id;
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('shows a team session every ticket in the organization', async () => {
    const rows = await asCustomer<{ id: string }[]>(null, 'SELECT id FROM tickets');
    const ids = rows.map((row) => row.id);
    expect(ids).toContain(ticketA);
    expect(ids).toContain(ticketB);
  });

  it('shows a customer session only its own ticket, even with no filter in the query', async () => {
    const rows = await asCustomer<{ id: string }[]>(customerA, 'SELECT id FROM tickets');
    expect(rows.map((row) => row.id)).toEqual([ticketA]);
  });

  it('keeps the customers table to the signed-in customer', async () => {
    const rows = await asCustomer<{ id: string }[]>(customerB, 'SELECT id FROM customers');
    expect(rows.map((row) => row.id)).toEqual([customerB]);
  });

  it('keeps ticket messages behind the ticket they belong to', async () => {
    await request(server())
      .post(`/api/v1/tickets/${ticketB}/messages`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ body: 'A reply that belongs to customer B.', isInternal: false })
      .expect(201);

    const forA = await asCustomer<{ ticket_id: string }[]>(customerA, 'SELECT ticket_id FROM ticket_messages');
    expect(forA.every((row) => row.ticket_id === ticketA)).toBe(true);
    const forB = await asCustomer<{ ticket_id: string }[]>(customerB, 'SELECT ticket_id FROM ticket_messages');
    expect(forB.length).toBeGreaterThan(0);
    expect(forB.every((row) => row.ticket_id === ticketB)).toBe(true);
  });

  it('refuses a customer session that tries to write into another customer\'s ticket', async () => {
    let message = '';
    try {
      await asCustomer(
        customerA,
        `INSERT INTO tickets (id, organization_id, ticket_number, subject, description, status, priority, customer_id, created_at, updated_at, last_activity_at, version)
         VALUES (gen_random_uuid(), '${owner.organization.id}', 'X-1', 'forged', 'forged', 'open', 'normal', '${customerB}', now(), now(), now(), 0)`
      );
    } catch (caught) {
      message = (caught as Error).message;
    }
    expect(message).toMatch(/row-level security|violates|permission denied/i);
  });
});
