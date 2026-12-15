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
  membership: { id: string };
}

/** USR-10: one member's activity, merged from the audit trail and the ticket activity feed. */
describe('member activity (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let owner: Session;
  let other: Session;
  let agent: Session;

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

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ send: async (message: MailMessage) => { sent.push(message); } })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();

    owner = await register(`Activity ${stamp}`, `activity-owner-${stamp}@example.test`);
    other = await register(`Activity other ${stamp}`, `activity-other-${stamp}@example.test`);

    const roles = await request(server()).get('/api/v1/roles').set(auth(owner)).expect(200);
    const agentRole = (roles.body as Array<{ id: string; key: string }>).find((row) => row.key === 'agent');
    if (!agentRole) throw new Error('no agent role');
    const agentEmail = `activity-agent-${stamp}@example.test`;
    await request(server()).post('/api/v1/invitations').set(auth(owner)).send({ email: agentEmail, roleId: agentRole.id }).expect(201);
    await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token: tokenFrom(agentEmail, '/accept-invitation'), fullName: 'Activity Agent', password: memberPassword })
      .expect(201);
    agent = (await request(server()).post('/api/v1/auth/login').send({ email: agentEmail, password: memberPassword }).expect(200))
      .body as Session;

    const customer = await request(server())
      .post('/api/v1/customers')
      .set(auth(owner))
      .send({ fullName: 'Activity Customer', email: `activity-customer-${stamp}@example.test` })
      .expect(201);
    const ticket = await request(server())
      .post('/api/v1/tickets')
      .set(auth(owner))
      .send({ subject: `Activity ticket ${stamp}`, description: 'Trail fixture.', customerId: customer.body.id })
      .expect(201);
    await request(server())
      .patch(`/api/v1/tickets/${ticket.body.id}/assign`)
      .set(auth(owner))
      .send({ membershipId: agent.membership.id })
      .expect(200);
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  it('returns the member’s own events, newest first, from both trails', async () => {
    const response = await request(server())
      .get(`/api/v1/users/${owner.membership.id}/activity?limit=50`)
      .set(auth(owner))
      .expect(200);
    const rows = response.body as Array<{ at: string; source: string; action: string }>;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((row) => row.source === 'audit')).toBe(true);
    const times = rows.map((row) => new Date(row.at).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('shows the assignment on the ticket trail of the member who made it', async () => {
    const response = await request(server())
      .get(`/api/v1/users/${owner.membership.id}/activity`)
      .set(auth(owner))
      .expect(200);
    const rows = response.body as Array<{ source: string; action: string; ticketNumber: string | null }>;
    const assignment = rows.find((row) => row.source === 'ticket' && row.action === 'assigned');
    expect(assignment).toBeDefined();
    expect(assignment?.ticketNumber).toMatch(/^[A-Z0-9]+-\d+$/);
  });

  it('refuses a member of another organization as a 404', async () => {
    const otherMembers = await request(server()).get('/api/v1/users').set(auth(other)).expect(200);
    const foreignId = (otherMembers.body as Array<{ membershipId: string }>)[0]?.membershipId;
    await request(server()).get(`/api/v1/users/${foreignId}/activity`).set(auth(owner)).expect(404);
  });

  it('refuses the trail to a role without users.activity.view', async () => {
    const response = await request(server())
      .get(`/api/v1/users/${owner.membership.id}/activity`)
      .set(auth(agent))
      .expect(403);
    expect(response.body.error.code).toBe('PERMISSION_DENIED');
  });
});
