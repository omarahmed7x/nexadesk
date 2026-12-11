import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const password = 'Str0ngPassword!x';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
  membership: { id: string };
}

/**
 * The rows of docs/04-security.md §ISO that had no test of their own. The rest of the table is
 * covered by the isolation suites (tickets, customers, conversations, realtime, portal) and is
 * named there.
 */
describe('ISO matrix (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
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
    prisma = app.get(PrismaService);

    ownerA = await register(`Iso A ${stamp}`, `iso-a-${stamp}@example.test`);
    ownerB = await register(`Iso B ${stamp}`, `iso-b-${stamp}@example.test`);
  }, 90_000);

  afterAll(async () => {
    await app.close();
  });

  it('ISO-09: a search for a word that only exists in another organization returns nothing', async () => {
    const customerB = await request(server())
      .post('/api/v1/customers')
      .set(auth(ownerB))
      .send({ fullName: `Zebra Customer ${stamp}`, email: `zebra-${stamp}@example.test` })
      .expect(201);
    await request(server())
      .post('/api/v1/tickets')
      .set(auth(ownerB))
      .send({ subject: `Zebra ticket ${stamp}`, description: 'Only organization B has this.', customerId: customerB.body.id })
      .expect(201);

    const tickets = await request(server())
      .get(`/api/v1/tickets?search=Zebra`)
      .set(auth(ownerA))
      .expect(200);
    expect((tickets.body.items as unknown[]).length).toBe(0);

    const customers = await request(server())
      .get(`/api/v1/customers?search=Zebra`)
      .set(auth(ownerA))
      .expect(200);
    expect((customers.body.items as unknown[]).length).toBe(0);

    // The same search inside B does find it, so the empty result above is isolation, not a bug.
    const ownTickets = await request(server()).get(`/api/v1/tickets?search=Zebra`).set(auth(ownerB)).expect(200);
    expect((ownTickets.body.items as unknown[]).length).toBe(1);
  });

  it('ISO-25: a ticket cannot be linked to a customer from another organization', async () => {
    const customerB = await request(server())
      .post('/api/v1/customers')
      .set(auth(ownerB))
      .send({ fullName: `Foreign Customer ${stamp}`, email: `foreign-${stamp}@example.test` })
      .expect(201);

    const attempt = await request(server())
      .post('/api/v1/tickets')
      .set(auth(ownerA))
      .send({
        subject: 'Link to a foreign customer',
        description: 'This must not be allowed.',
        customerId: customerB.body.id
      });
    expect([400, 404, 409]).toContain(attempt.status);
    // Nothing was created for A.
    const tickets = await request(server()).get('/api/v1/tickets?search=Link to a foreign customer').set(auth(ownerA)).expect(200);
    expect((tickets.body.items as unknown[]).length).toBe(0);
  });

  it('ISO-15: a member removed from the organization cannot use a token issued before that', async () => {
    // The token works a moment ago.
    await request(server()).get('/api/v1/tickets').set(auth(ownerB)).expect(200);

    // Removal is a soft delete: there is no DELETE path for a membership (docs/03), so this is
    // exactly what the application does when somebody is taken out of the organization.
    await prisma.withTenantTransaction({ organizationId: ownerB.organization.id, userId: '' }, (tx) =>
      tx.membership.update({ where: { id: ownerB.membership.id }, data: { deletedAt: new Date() } })
    );

    const after = await request(server()).get('/api/v1/tickets').set(auth(ownerB)).expect(403);
    expect(after.body.error.code).toBe('MEMBERSHIP_REVOKED');
  });
});
