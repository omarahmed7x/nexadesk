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
  organization: { id: string };
  membership: { id: string };
  permissions: string[];
}

/**
 * docs/05-permissions.md §3, and Omar's decision of 11 Dec 2026: the ticket scope is a condition
 * in the query, applied to the list, direct access by id, the reports, the counters and the
 * export. A member sees the tickets assigned to them plus the unassigned tickets of their own
 * departments; a manager sees the departments they manage; `tickets.view.all` sees everything.
 */
describe('ticket data scope (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let owner: Session;
  let agentSupport: Session;
  let agentSales: Session;
  let manager: Session;
  let supportDeptId = '';
  let salesDeptId = '';
  const tickets: Record<string, string> = {};

  const server = () => app.getHttpServer();
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });

  const subjectsSeenBy = async (session: Session): Promise<string[]> => {
    const response = await request(server()).get('/api/v1/tickets?limit=100').set(auth(session)).expect(200);
    return (response.body.items as Array<{ subject: string }>).map((row) => row.subject).sort();
  };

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

    const ownerEmail = `scope-owner-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `Scope ${stamp}`, fullName: 'Owner', email: ownerEmail, password })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(ownerEmail, '/verify-email') }).expect(200);
    owner = (await request(server()).post('/api/v1/auth/login').send({ email: ownerEmail, password }).expect(200)).body as Session;

    const support = await request(server())
      .post('/api/v1/departments')
      .set(auth(owner))
      .send({ name: `Support ${stamp}` })
      .expect(201);
    supportDeptId = support.body.id as string;
    const sales = await request(server())
      .post('/api/v1/departments')
      .set(auth(owner))
      .send({ name: `Sales ${stamp}` })
      .expect(201);
    salesDeptId = sales.body.id as string;

    agentSupport = await join('agent', `scope-a-${stamp}@example.test`, 'Agent');
    agentSales = await join('agent', `scope-b-${stamp}@example.test`, 'Agent');
    manager = await join('manager', `scope-m-${stamp}@example.test`, 'Manager');

    await request(server())
      .put(`/api/v1/departments/${supportDeptId}/members`)
      .set(auth(owner))
      .send({ membershipIds: [agentSupport.membership.id] })
      .expect(200);
    await request(server())
      .put(`/api/v1/departments/${salesDeptId}/members`)
      .set(auth(owner))
      .send({ membershipIds: [agentSales.membership.id] })
      .expect(200);
    // The manager manages Support without being a member of it.
    await request(server())
      .patch(`/api/v1/departments/${supportDeptId}`)
      .set(auth(owner))
      .send({ managerMembershipId: manager.membership.id })
      .expect(200);

    const customer = await request(server())
      .post('/api/v1/customers')
      .set(auth(owner))
      .send({ fullName: 'Scope Customer', email: `scope-customer-${stamp}@example.test` })
      .expect(201);

    const make = async (subject: string, departmentId: string, assignTo?: string): Promise<string> => {
      const created = await request(server())
        .post('/api/v1/tickets')
        .set(auth(owner))
        .send({ subject, description: 'Scope fixture.', customerId: customer.body.id, departmentId })
        .expect(201);
      if (assignTo) {
        await request(server())
          .patch(`/api/v1/tickets/${created.body.id}/assign`)
          .set(auth(owner))
          .send({ membershipId: assignTo })
          .expect(200);
      }
      return created.body.id as string;
    };

    tickets.supportAssigned = await make(`S-assigned-${stamp}`, supportDeptId, agentSupport.membership.id);
    tickets.supportUnassigned = await make(`S-unassigned-${stamp}`, supportDeptId);
    tickets.salesUnassigned = await make(`X-unassigned-${stamp}`, salesDeptId);
    tickets.salesAssigned = await make(`X-assigned-${stamp}`, salesDeptId, agentSales.membership.id);
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  async function join(roleKey: string, email: string, fullName: string): Promise<Session> {
    const role = await request(server())
      .get('/api/v1/roles')
      .set(auth(owner))
      .expect(200);
    const roleRow = (role.body as Array<{ id: string; key: string }>).find((row) => row.key === roleKey);
    if (!roleRow) throw new Error(`no role ${roleKey}`);

    await request(server()).post('/api/v1/invitations').set(auth(owner)).send({ email, roleId: roleRow.id }).expect(201);
    const token = tokenFrom(email, '/accept-invitation');
    await request(server()).post('/api/v1/invitations/accept').send({ token, fullName, password: memberPassword }).expect(201);
    return (await request(server()).post('/api/v1/auth/login').send({ email, password: memberPassword }).expect(200))
      .body as Session;
  }

  it('shows a member their assigned tickets plus the unassigned ones in their own department', async () => {
    expect(await subjectsSeenBy(agentSupport)).toEqual([`S-assigned-${stamp}`, `S-unassigned-${stamp}`]);
    expect(await subjectsSeenBy(agentSales)).toEqual([`X-assigned-${stamp}`, `X-unassigned-${stamp}`]);
  });

  it('shows a manager the departments they manage and nothing else', async () => {
    expect(await subjectsSeenBy(manager)).toEqual([`S-assigned-${stamp}`, `S-unassigned-${stamp}`]);
  });

  it('still shows the owner every ticket in the organization', async () => {
    expect(await subjectsSeenBy(owner)).toHaveLength(4);
  });

  it('refuses direct access to a ticket outside the scope, as a 404 and not a hint', async () => {
    await request(server()).get(`/api/v1/tickets/${tickets.salesUnassigned}`).set(auth(agentSupport)).expect(404);
    await request(server()).get(`/api/v1/tickets/${tickets.salesAssigned}`).set(auth(agentSupport)).expect(404);
    // Its messages and attachments follow the same rule.
    await request(server()).get(`/api/v1/tickets/${tickets.salesAssigned}/messages`).set(auth(agentSupport)).expect(404);
    // In scope is still fine.
    await request(server()).get(`/api/v1/tickets/${tickets.supportAssigned}`).set(auth(agentSupport)).expect(200);
  });

  it('cannot be widened by asking for another department or searching for it', async () => {
    // A department filter the caller does not belong to changes nothing: the scope is an AND.
    const filtered = await request(server())
      .get(`/api/v1/tickets?departmentId=${salesDeptId}&limit=100`)
      .set(auth(agentSupport))
      .expect(200);
    expect((filtered.body.items as Array<{ subject: string }>).map((row) => row.subject).sort()).toEqual([
      `S-assigned-${stamp}`,
      `S-unassigned-${stamp}`
    ]);

    // Searching for a subject that exists in another department finds nothing.
    const search = await request(server()).get(`/api/v1/tickets?search=X-unassigned&limit=100`).set(auth(agentSupport)).expect(200);
    expect((search.body.items as unknown[]).length).toBe(0);

    // The CSV export reads the same `where`, so the same filter is equally inert there. An agent
    // holds no `tickets.export`, so this half runs as the manager, who manages Support only.
    const csv = await request(server())
      .get(`/api/v1/tickets/export.csv?departmentId=${salesDeptId}`)
      .set(auth(manager))
      .expect(200);
    expect(String(csv.text)).toContain(`S-assigned-${stamp}`);
    expect(String(csv.text)).toContain(`S-unassigned-${stamp}`);
    expect(String(csv.text)).not.toContain(`X-assigned-${stamp}`);
  });

  it('applies the same scope to the reports, the counters and the export', async () => {
    // The manager holds reports.view and manages Support, so the report counts Support's tickets.
    const report = await request(server()).get('/api/v1/reports/tickets').set(auth(manager)).expect(200);
    expect(report.body.created).toBe(2);

    const csv = await request(server()).get('/api/v1/reports/tickets/export.csv').set(auth(manager)).expect(200);
    const allRow = String(csv.text)
      .split('\n')
      .find((line) => line.startsWith('ALL'));
    expect(allRow?.split(',')[1]).toBe('2');

    const ownerReport = await request(server()).get('/api/v1/reports/tickets').set(auth(owner)).expect(200);
    expect(ownerReport.body.created).toBe(4);

    // The counter counts the same two Support tickets, not the organization's four.
    const dashboard = await request(server()).get('/api/v1/dashboard/summary').set(auth(manager)).expect(200);
    expect(dashboard.body.openTickets).toBe(2);
    const ownerDashboard = await request(server()).get('/api/v1/dashboard/summary').set(auth(owner)).expect(200);
    expect(ownerDashboard.body.openTickets).toBe(4);
  });

  it('reflects a department move immediately, without signing in again', async () => {
    await request(server())
      .put(`/api/v1/departments/${supportDeptId}/members`)
      .set(auth(owner))
      .send({ membershipIds: [] })
      .expect(200);
    await request(server())
      .put(`/api/v1/departments/${salesDeptId}/members`)
      .set(auth(owner))
      .send({ membershipIds: [agentSales.membership.id, agentSupport.membership.id] })
      .expect(200);

    // Same token as before: the department links are read on every request.
    expect(await subjectsSeenBy(agentSupport)).toEqual([`S-assigned-${stamp}`, `X-unassigned-${stamp}`]);
    await request(server()).get(`/api/v1/tickets/${tickets.supportUnassigned}`).set(auth(agentSupport)).expect(404);
    await request(server()).get(`/api/v1/tickets/${tickets.salesUnassigned}`).set(auth(agentSupport)).expect(200);
  });

  it('keeps another organization out of the picture', async () => {
    const otherEmail = `scope-other-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `Scope Other ${stamp}`, fullName: 'Other', email: otherEmail, password })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(otherEmail, '/verify-email') }).expect(200);
    const other = (await request(server()).post('/api/v1/auth/login').send({ email: otherEmail, password }).expect(200)).body as Session;

    expect(await subjectsSeenBy(other)).toEqual([]);
    await request(server()).get(`/api/v1/tickets/${tickets.supportAssigned}`).set(auth(other)).expect(404);
  });
});
