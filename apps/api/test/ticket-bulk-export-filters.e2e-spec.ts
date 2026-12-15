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
 * TKT-06 (saved filters), TKT-08 (bulk actions) and TKT-09 (CSV export of the list).
 *
 * The three share one filter object and one `where`, so what these tests really guard is that the
 * export and the bulk path cannot see more than the list does, and that a refused ticket inside a
 * batch is reported instead of quietly skipped.
 */
describe('ticket bulk actions, CSV export and saved filters (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let owner: Session;
  let other: Session;
  let agent: Session;
  let limited: Session;
  let customerId = '';
  let supportDeptId = '';
  let salesDeptId = '';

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

  async function join(roleKey: string, email: string, fullName: string): Promise<Session> {
    const roles = await request(server()).get('/api/v1/roles').set(auth(owner)).expect(200);
    const role = (roles.body as Array<{ id: string; key: string }>).find((row) => row.key === roleKey);
    if (!role) throw new Error(`no role ${roleKey}`);
    await request(server()).post('/api/v1/invitations').set(auth(owner)).send({ email, roleId: role.id }).expect(201);
    const token = tokenFrom(email, '/accept-invitation');
    await request(server()).post('/api/v1/invitations/accept').send({ token, fullName, password: memberPassword }).expect(201);
    return (await request(server()).post('/api/v1/auth/login').send({ email, password: memberPassword }).expect(200))
      .body as Session;
  }

  async function makeTicket(subject: string, extra: Record<string, unknown> = {}): Promise<{ id: string; ticketNumber: string; version: number }> {
    const created = await request(server())
      .post('/api/v1/tickets')
      .set(auth(owner))
      .send({ subject, description: 'Bulk and export fixture.', customerId, ...extra })
      .expect(201);
    return created.body as { id: string; ticketNumber: string; version: number };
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

    owner = await register(`Bulk ${stamp}`, `bulk-owner-${stamp}@example.test`);
    other = await register(`Bulk other ${stamp}`, `bulk-other-${stamp}@example.test`);

    const support = await request(server()).post('/api/v1/departments').set(auth(owner)).send({ name: `Support ${stamp}` }).expect(201);
    supportDeptId = support.body.id as string;
    const sales = await request(server()).post('/api/v1/departments').set(auth(owner)).send({ name: `Sales ${stamp}` }).expect(201);
    salesDeptId = sales.body.id as string;

    const customer = await request(server())
      .post('/api/v1/customers')
      .set(auth(owner))
      .send({ fullName: 'Bulk Customer', email: `bulk-customer-${stamp}@example.test` })
      .expect(201);
    customerId = customer.body.id as string;

    agent = await join('agent', `bulk-agent-${stamp}@example.test`, 'Bulk Agent');

    // A member whose role may read tickets but not save a view: the narrowest case for the guard.
    const viewerRole = await request(server())
      .post('/api/v1/roles')
      .set(auth(owner))
      .send({ name: `Viewer ${stamp}`, permissionKeys: ['tickets.view'] })
      .expect(201);
    const limitedEmail = `bulk-viewer-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/invitations')
      .set(auth(owner))
      .send({ email: limitedEmail, roleId: viewerRole.body.id })
      .expect(201);
    await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token: tokenFrom(limitedEmail, '/accept-invitation'), fullName: 'Viewer', password: memberPassword })
      .expect(201);
    limited = (await request(server()).post('/api/v1/auth/login').send({ email: limitedEmail, password: memberPassword }).expect(200))
      .body as Session;
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  describe('CSV export of the list', () => {
    it('downloads the tickets with a header row and the organization’s own rows', async () => {
      const ticket = await makeTicket(`Export me ${stamp}`);
      const response = await request(server())
        .get('/api/v1/tickets/export.csv')
        .set(auth(owner))
        .expect(200);

      expect(response.headers['content-type']).toContain('text/csv');
      expect(response.headers['content-disposition']).toContain('attachment');
      const body = response.text;
      expect(body.charCodeAt(0)).toBe(0xfeff); // the BOM Excel needs
      expect(body).toContain('Ticket,Subject,Status,Priority,Customer');
      expect(body).toContain(ticket.ticketNumber);
      expect(body).toContain(`Export me ${stamp}`);
    });

    it('never contains another organization’s tickets', async () => {
      const mine = await makeTicket(`Only mine ${stamp}`);
      const theirs = await request(server())
        .post('/api/v1/tickets')
        .set(auth(other))
        .send({ subject: `Not yours ${stamp}`, description: 'Other tenant.', customerId: (await request(server())
          .post('/api/v1/customers')
          .set(auth(other))
          .send({ fullName: 'Other Customer', email: `bulk-other-customer-${stamp}@example.test` })
          .expect(201)).body.id })
        .expect(201);

      const response = await request(server()).get('/api/v1/tickets/export.csv').set(auth(owner)).expect(200);
      expect(response.text).toContain(mine.ticketNumber);
      expect(response.text).not.toContain(theirs.body.ticketNumber);
      expect(response.text).not.toContain(`Not yours ${stamp}`);
    });

    it('honours the same filters as the list', async () => {
      await makeTicket(`Filtered out ${stamp}`, { priority: 'low' });
      const urgent = await makeTicket(`Filtered in ${stamp}`, { priority: 'urgent' });

      const response = await request(server())
        .get('/api/v1/tickets/export.csv?priority=urgent')
        .set(auth(owner))
        .expect(200);
      expect(response.text).toContain(urgent.ticketNumber);
      expect(response.text).not.toContain(`Filtered out ${stamp}`);

      const search = await request(server())
        .get(`/api/v1/tickets/export.csv?search=Filtered%20out%20${stamp}`)
        .set(auth(owner))
        .expect(200);
      expect(search.text).toContain(`Filtered out ${stamp}`);
      expect(search.text).not.toContain(`Filtered in ${stamp}`);
    });

    it('neutralises a subject that a spreadsheet would treat as a formula', async () => {
      await makeTicket(`=HYPERLINK("http://example.test","click") ${stamp}`);
      const response = await request(server()).get('/api/v1/tickets/export.csv').set(auth(owner)).expect(200);
      expect(response.text).toContain(`"'=HYPERLINK(""http://example.test"",""click"") ${stamp}"`);
    });

    it('refuses the export to a role without tickets.export', async () => {
      const response = await request(server()).get('/api/v1/tickets/export.csv').set(auth(agent)).expect(403);
      expect(response.body.error.code).toBe('PERMISSION_DENIED');
    });
  });

  describe('bulk actions', () => {
    it('assigns several tickets in one call and records the change on each', async () => {
      const first = await makeTicket(`Bulk assign one ${stamp}`);
      const second = await makeTicket(`Bulk assign two ${stamp}`);

      const response = await request(server())
        .post('/api/v1/tickets/bulk')
        .set(auth(owner))
        .send({ action: 'assign', ticketIds: [first.id, second.id], membershipId: agent.membership.id })
        .expect(200);
      expect(response.body.updated).toHaveLength(2);
      expect(response.body.failed).toHaveLength(0);

      for (const ticket of [first, second]) {
        const detail = await request(server()).get(`/api/v1/tickets/${ticket.id}`).set(auth(owner)).expect(200);
        expect(detail.body.assignedMembershipId).toBe(agent.membership.id);
        const activity = await request(server()).get(`/api/v1/tickets/${ticket.id}/activity`).set(auth(owner)).expect(200);
        expect((activity.body as Array<{ action: string }>).some((row) => row.action === 'assigned')).toBe(true);
      }
    });

    it('reports the ticket that cannot move and still changes the rest', async () => {
      const movable = await makeTicket(`Bulk move ${stamp}`);
      const closed = await makeTicket(`Bulk closed ${stamp}`);
      await request(server())
        .patch(`/api/v1/tickets/${closed.id}/status`)
        .set(auth(owner))
        .send({ status: 'closed', version: closed.version })
        .expect(200);

      const response = await request(server())
        .post('/api/v1/tickets/bulk')
        .set(auth(owner))
        .send({ action: 'status', ticketIds: [movable.id, closed.id], status: 'in_progress' })
        .expect(200);

      expect(response.body.updated).toEqual([movable.id]);
      expect(response.body.failed).toHaveLength(1);
      expect(response.body.failed[0]).toMatchObject({ id: closed.id, code: 'TICKET_INVALID_TRANSITION' });

      const moved = await request(server()).get(`/api/v1/tickets/${movable.id}`).set(auth(owner)).expect(200);
      expect(moved.body.status).toBe('in_progress');
    });

    it('changes the priority of several tickets', async () => {
      const first = await makeTicket(`Bulk priority one ${stamp}`);
      const second = await makeTicket(`Bulk priority two ${stamp}`);

      await request(server())
        .post('/api/v1/tickets/bulk')
        .set(auth(owner))
        .send({ action: 'priority', ticketIds: [first.id, second.id], priority: 'high' })
        .expect(200);

      for (const ticket of [first, second]) {
        const detail = await request(server()).get(`/api/v1/tickets/${ticket.id}`).set(auth(owner)).expect(200);
        expect(detail.body.priority).toBe('high');
      }
    });

    it('moves tickets to another department, and refuses a department from another organization', async () => {
      const ticket = await makeTicket(`Bulk department ${stamp}`, { departmentId: supportDeptId });

      await request(server())
        .post('/api/v1/tickets/bulk')
        .set(auth(owner))
        .send({ action: 'department', ticketIds: [ticket.id], departmentId: salesDeptId })
        .expect(200);
      const moved = await request(server()).get(`/api/v1/tickets/${ticket.id}`).set(auth(owner)).expect(200);
      expect(moved.body.departmentId).toBe(salesDeptId);

      const foreignDepartment = await request(server())
        .post('/api/v1/departments')
        .set(auth(other))
        .send({ name: `Foreign ${stamp}` })
        .expect(201);
      const refused = await request(server())
        .post('/api/v1/tickets/bulk')
        .set(auth(owner))
        .send({ action: 'department', ticketIds: [ticket.id], departmentId: foreignDepartment.body.id })
        .expect(200);
      expect(refused.body.updated).toHaveLength(0);
      expect(refused.body.failed[0]).toMatchObject({ id: ticket.id, code: 'DEPARTMENT_NOT_FOUND' });
    });

    it('refuses the bulk endpoint to a role without tickets.bulk', async () => {
      const ticket = await makeTicket(`Bulk forbidden ${stamp}`);
      const response = await request(server())
        .post('/api/v1/tickets/bulk')
        .set(auth(agent))
        .send({ action: 'priority', ticketIds: [ticket.id], priority: 'high' })
        .expect(403);
      expect(response.body.error.code).toBe('PERMISSION_DENIED');
    });

    it('rejects a batch larger than fifty tickets before touching anything', async () => {
      const ids = Array.from({ length: 51 }, () => '00000000-0000-4000-8000-000000000000');
      await request(server())
        .post('/api/v1/tickets/bulk')
        .set(auth(owner))
        .send({ action: 'priority', ticketIds: ids, priority: 'high' })
        .expect(400);
    });
  });

  describe('saved filters', () => {
    it('saves a filter, lists it back and deletes it', async () => {
      const created = await request(server())
        .post('/api/v1/tickets/filters')
        .set(auth(owner))
        .send({ name: `My urgent ${stamp}`, query: { status: 'open', priority: 'urgent', search: 'checkout' } })
        .expect(201);
      expect(created.body.query).toEqual({ status: 'open', priority: 'urgent', search: 'checkout' });

      const listed = await request(server()).get('/api/v1/tickets/filters').set(auth(owner)).expect(200);
      expect((listed.body as Array<{ id: string }>).map((row) => row.id)).toContain(created.body.id);

      await request(server()).delete(`/api/v1/tickets/filters/${created.body.id}`).set(auth(owner)).expect(204);
      const after = await request(server()).get('/api/v1/tickets/filters').set(auth(owner)).expect(200);
      expect((after.body as Array<{ id: string }>).map((row) => row.id)).not.toContain(created.body.id);
    });

    it('refuses the same name twice for the same member', async () => {
      await request(server())
        .post('/api/v1/tickets/filters')
        .set(auth(owner))
        .send({ name: `Duplicate ${stamp}`, query: { status: 'open' } })
        .expect(201);
      const response = await request(server())
        .post('/api/v1/tickets/filters')
        .set(auth(owner))
        .send({ name: `Duplicate ${stamp}`, query: { status: 'closed' } })
        .expect(409);
      expect(response.body.error.code).toBe('FILTER_EXISTS');
    });

    it('keeps each member’s filters private, and another organization cannot delete them', async () => {
      const mine = await request(server())
        .post('/api/v1/tickets/filters')
        .set(auth(owner))
        .send({ name: `Private ${stamp}`, query: { status: 'pending' } })
        .expect(201);

      const agentFilters = await request(server()).get('/api/v1/tickets/filters').set(auth(agent)).expect(200);
      expect((agentFilters.body as Array<{ id: string }>).map((row) => row.id)).not.toContain(mine.body.id);

      await request(server()).delete(`/api/v1/tickets/filters/${mine.body.id}`).set(auth(agent)).expect(404);
      await request(server()).delete(`/api/v1/tickets/filters/${mine.body.id}`).set(auth(other)).expect(404);

      const stillThere = await request(server()).get('/api/v1/tickets/filters').set(auth(owner)).expect(200);
      expect((stillThere.body as Array<{ id: string }>).map((row) => row.id)).toContain(mine.body.id);
    });

    it('refuses saving to a role without tickets.filters.save, and lets an agent keep their own', async () => {
      const refused = await request(server())
        .post('/api/v1/tickets/filters')
        .set(auth(limited))
        .send({ name: 'Viewer view', query: { status: 'open' } })
        .expect(403);
      expect(refused.body.error.code).toBe('PERMISSION_DENIED');

      // An agent holds tickets.filters.save: the queue is theirs to slice.
      const saved = await request(server())
        .post('/api/v1/tickets/filters')
        .set(auth(agent))
        .send({ name: `Agent view ${stamp}`, query: { assignedToMe: true } })
        .expect(201);
      const listed = await request(server()).get('/api/v1/tickets/filters').set(auth(agent)).expect(200);
      expect((listed.body as Array<{ id: string }>).map((row) => row.id)).toEqual([saved.body.id]);
    });
  });
});
