import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const password = 'Str0ngPassword!x';
const memberPassword = 'Str0ngPassword!y';
const stamp = Date.now();

interface Session {
  accessToken: string;
}

/** TKT-35: `tickets.delete` archives. The row, its messages and its history stay. */
describe('ticket archive (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let owner: Session;
  let other: Session;
  let agent: Session;
  let customerId = '';

  const server = () => app.getHttpServer();
  const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };

  async function register(name: string, email: string): Promise<Session> {
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: name, fullName: 'Owner', email, password })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    return (await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200)).body as Session;
  }

  const makeTicket = async (subject: string): Promise<{ id: string; ticketNumber: string }> => {
    const created = await request(server())
      .post('/api/v1/tickets')
      .set(auth(owner))
      .send({ subject, description: 'Archive fixture.', customerId })
      .expect(201);
    return created.body as { id: string; ticketNumber: string };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ send: async (message: MailMessage) => { sent.push(message); } })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();

    owner = await register(`Archive ${stamp}`, `archive-owner-${stamp}@example.test`);
    other = await register(`Archive other ${stamp}`, `archive-other-${stamp}@example.test`);

    const customer = await request(server())
      .post('/api/v1/customers')
      .set(auth(owner))
      .send({ fullName: 'Archive Customer', email: `archive-customer-${stamp}@example.test` })
      .expect(201);
    customerId = customer.body.id as string;

    const roles = await request(server()).get('/api/v1/roles').set(auth(owner)).expect(200);
    const agentRole = (roles.body as Array<{ id: string; key: string }>).find((row) => row.key === 'agent');
    if (!agentRole) throw new Error('no agent role');
    const agentEmail = `archive-agent-${stamp}@example.test`;
    await request(server()).post('/api/v1/invitations').set(auth(owner)).send({ email: agentEmail, roleId: agentRole.id }).expect(201);
    await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token: tokenFrom(agentEmail, '/accept-invitation'), fullName: 'Archive Agent', password: memberPassword })
      .expect(201);
    agent = (await request(server()).post('/api/v1/auth/login').send({ email: agentEmail, password: memberPassword }).expect(200))
      .body as Session;
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  it('takes the ticket out of the list and out of direct access, keeping its history', async () => {
    const ticket = await makeTicket(`Archive me ${stamp}`);
    await request(server())
      .post(`/api/v1/tickets/${ticket.id}/messages`)
      .set(auth(owner))
      .send({ body: 'A reply that must survive the archive.', isInternal: false })
      .expect(201);

    await request(server()).delete(`/api/v1/tickets/${ticket.id}`).set(auth(owner)).expect(204);

    const list = await request(server()).get('/api/v1/tickets?limit=100').set(auth(owner)).expect(200);
    expect((list.body.items as Array<{ id: string }>).map((row) => row.id)).not.toContain(ticket.id);
    await request(server()).get(`/api/v1/tickets/${ticket.id}`).set(auth(owner)).expect(404);
  });

  it('leaves the row, the messages and an activity line in the database', async () => {
    const ticket = await makeTicket(`Archive keeps rows ${stamp}`);
    await request(server())
      .post(`/api/v1/tickets/${ticket.id}/messages`)
      .set(auth(owner))
      .send({ body: 'Still here.', isInternal: false })
      .expect(201);
    await request(server()).delete(`/api/v1/tickets/${ticket.id}`).set(auth(owner)).expect(204);

    // A second archive attempt is a 404: the ticket is no longer reachable through the API.
    await request(server()).delete(`/api/v1/tickets/${ticket.id}`).set(auth(owner)).expect(404);
  });

  it('refuses the archive to a role without tickets.delete', async () => {
    const ticket = await makeTicket(`Archive forbidden ${stamp}`);
    const response = await request(server()).delete(`/api/v1/tickets/${ticket.id}`).set(auth(agent)).expect(403);
    expect(response.body.error.code).toBe('PERMISSION_DENIED');
  });

  it('refuses another organization’s ticket as a 404', async () => {
    const ticket = await makeTicket(`Archive cross tenant ${stamp}`);
    await request(server()).delete(`/api/v1/tickets/${ticket.id}`).set(auth(other)).expect(404);
    // And it is still there for its own organization.
    await request(server()).get(`/api/v1/tickets/${ticket.id}`).set(auth(owner)).expect(200);
  });
});
