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

/**
 * `reports.view.own` is the narrow report right an agent holds: the numbers are theirs, not the
 * organization's. `reports.view` keeps the organization-wide (or department) scope, and a member
 * with neither sees nothing.
 */
describe('reports with reports.view.own (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let owner: Session;
  let agent: Session;
  let stranger: Session;
  let departmentId = '';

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

  async function join(roleId: string, email: string, fullName: string): Promise<Session> {
    await request(server()).post('/api/v1/invitations').set(auth(owner)).send({ email, roleId }).expect(201);
    await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token: tokenFrom(email, '/accept-invitation'), fullName, password: memberPassword })
      .expect(201);
    return (await request(server()).post('/api/v1/auth/login').send({ email, password: memberPassword }).expect(200))
      .body as Session;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ send: async (message: MailMessage) => { sent.push(message); } })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();

    owner = await register(`Reports ${stamp}`, `reports-owner-${stamp}@example.test`);
    const department = await request(server()).post('/api/v1/departments').set(auth(owner)).send({ name: `Reports ${stamp}` }).expect(201);
    departmentId = department.body.id as string;

    const roles = await request(server()).get('/api/v1/roles').set(auth(owner)).expect(200);
    const agentRole = (roles.body as Array<{ id: string; key: string }>).find((row) => row.key === 'agent');
    if (!agentRole) throw new Error('no agent role');
    agent = await join(agentRole.id, `reports-agent-${stamp}@example.test`, 'Reports Agent');

    const noReportRole = await request(server())
      .post('/api/v1/roles')
      .set(auth(owner))
      .send({ name: `No reports ${stamp}`, permissionKeys: ['tickets.view'] })
      .expect(201);
    stranger = await join(noReportRole.body.id, `reports-stranger-${stamp}@example.test`, 'Stranger');

    const customer = await request(server())
      .post('/api/v1/customers')
      .set(auth(owner))
      .send({ fullName: 'Reports Customer', email: `reports-customer-${stamp}@example.test` })
      .expect(201);

    const make = async (subject: string, assignTo?: string): Promise<void> => {
      const created = await request(server())
        .post('/api/v1/tickets')
        .set(auth(owner))
        .send({ subject, description: 'Report fixture.', customerId: customer.body.id, departmentId })
        .expect(201);
      if (assignTo) {
        await request(server())
          .patch(`/api/v1/tickets/${created.body.id}/assign`)
          .set(auth(owner))
          .send({ membershipId: assignTo })
          .expect(200);
      }
    };

    await make(`Report mine one ${stamp}`, agent.membership.id);
    await make(`Report mine two ${stamp}`, agent.membership.id);
    // Unassigned in the agent's department: visible in the list, but not part of "their" numbers.
    await make(`Report queue ${stamp}`);
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  it('gives an agent numbers for their own tickets only', async () => {
    const response = await request(server()).get('/api/v1/reports/tickets').set(auth(agent)).expect(200);
    expect(response.body.created).toBe(2);
  });

  it('gives the owner every ticket in the organization', async () => {
    const response = await request(server()).get('/api/v1/reports/tickets').set(auth(owner)).expect(200);
    expect(response.body.created).toBe(3);
  });

  it('lets the narrow right read the SLA report too', async () => {
    await request(server()).get('/api/v1/reports/sla').set(auth(agent)).expect(200);
  });

  it('keeps the CSV export on reports.export, which an agent does not hold', async () => {
    const response = await request(server()).get('/api/v1/reports/tickets/export.csv').set(auth(agent)).expect(403);
    expect(response.body.error.code).toBe('PERMISSION_DENIED');
  });

  it('refuses a member who holds neither report right', async () => {
    const tickets = await request(server()).get('/api/v1/reports/tickets').set(auth(stranger)).expect(403);
    expect(tickets.body.error.code).toBe('PERMISSION_DENIED');
    await request(server()).get('/api/v1/reports/sla').set(auth(stranger)).expect(403);
  });
});
