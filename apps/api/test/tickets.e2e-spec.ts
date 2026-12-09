import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const ownerPassword = 'Str0ngPassword!x';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
}

describe('tickets (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let ownerA: Session;
  let ownerB: Session;
  let customerId: string;
  let departmentId: string;

  const server = () => app.getHttpServer();
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };

  async function register(name: string, email: string): Promise<Session> {
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: name, fullName: 'Owner', email, password: ownerPassword })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    const login = await request(server()).post('/api/v1/auth/login').send({ email, password: ownerPassword }).expect(200);
    return login.body as Session;
  }

  async function createTicket(token: string, subject: string): Promise<{ id: string; ticketNumber: string; version: number }> {
    const response = await request(server())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${token}`)
      .send({ subject, description: 'Customer cannot complete the checkout.', customerId })
      .expect(201);
    return response.body as { id: string; ticketNumber: string; version: number };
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

    ownerA = await register(`Tickets A ${stamp}`, `tickets-a-${stamp}@example.test`);
    ownerB = await register(`Tickets B ${stamp}`, `tickets-b-${stamp}@example.test`);

    const customer = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ fullName: 'Ticket Customer', email: `ticket-customer-${stamp}@example.test` })
      .expect(201);
    customerId = customer.body.id;

    const department = await request(server())
      .post('/api/v1/departments')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ name: 'Support' })
      .expect(201);
    departmentId = department.body.id;
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('opens a ticket with a number built from the organization, and lists it', async () => {
    const ticket = await createTicket(ownerA.accessToken, 'Checkout fails');
    expect(ticket.ticketNumber).toMatch(/^[A-Z0-9]+-\d+$/);
    expect(ticket.version).toBe(0);

    const list = await request(server())
      .get('/api/v1/tickets')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].ticketNumber).toBe(ticket.ticketNumber);
    expect(list.body.items[0].customerName).toBe('Ticket Customer');
  });

  it('gives two tickets opened one after the other consecutive numbers', async () => {
    const first = await createTicket(ownerA.accessToken, 'Counter check one');
    const second = await createTicket(ownerA.accessToken, 'Counter check two');
    const numberOf = (value: string): number => Number(value.split('-').pop());
    expect(numberOf(second.ticketNumber)).toBe(numberOf(first.ticketNumber) + 1);
  });

  it('refuses to resolve without a public reply, then allows it after one', async () => {
    const ticket = await createTicket(ownerA.accessToken, 'Needs a reply');

    const refused = await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ status: 'resolved', version: 0 })
      .expect(400);
    expect(refused.body.error.code).toBe('TICKET_PUBLIC_REPLY_REQUIRED');

    await request(server())
      .post(`/api/v1/tickets/${ticket.id}/messages`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ body: 'We fixed the checkout, please try again.', isInternal: false })
      .expect(201);

    const resolved = await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ status: 'resolved', version: 0 })
      .expect(200);
    expect(resolved.body.status).toBe('resolved');
    expect(resolved.body.version).toBe(1);
  });

  it('will not move a closed ticket straight back to in_progress', async () => {
    const ticket = await createTicket(ownerA.accessToken, 'Close then move');

    const closed = await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ status: 'closed', version: 0 })
      .expect(200);
    expect(closed.body.status).toBe('closed');

    const refused = await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ status: 'in_progress', version: 1 })
      .expect(409);
    expect(refused.body.error.code).toBe('TICKET_INVALID_TRANSITION');
  });

  it('rejects a status change that carries an old version', async () => {
    const ticket = await createTicket(ownerA.accessToken, 'Version check');
    await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ status: 'pending', reason: 'Waiting on the customer', version: 0 })
      .expect(200);

    const stale = await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ status: 'in_progress', version: 0 })
      .expect(409);
    expect(stale.body.error.code).toBe('TICKET_CONFLICT');
  });

  it('keeps an internal note out of a list that asks for public messages only', async () => {
    const ticket = await createTicket(ownerA.accessToken, 'Internal note');
    await request(server())
      .post(`/api/v1/tickets/${ticket.id}/messages`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ body: 'Internal: this customer is on the enterprise plan.', isInternal: true })
      .expect(201);
    await request(server())
      .post(`/api/v1/tickets/${ticket.id}/messages`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ body: 'We are looking into it.', isInternal: false })
      .expect(201);

    const all = await request(server())
      .get(`/api/v1/tickets/${ticket.id}/messages`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);
    expect(all.body).toHaveLength(2);
    expect(all.body.filter((message: { isInternal: boolean }) => message.isInternal)).toHaveLength(1);
    expect(all.body[0].authorName).toBe('Owner');
  });

  it('never shows another organization’s ticket', async () => {
    const ticket = await createTicket(ownerA.accessToken, 'Private ticket');

    await request(server())
      .get(`/api/v1/tickets/${ticket.id}`)
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(404);
    await request(server())
      .get(`/api/v1/tickets/${ticket.id}/messages`)
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(404);
    await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .send({ status: 'closed', version: 0 })
      .expect(404);

    const listB = await request(server())
      .get('/api/v1/tickets')
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(200);
    expect(listB.body.total).toBe(0);
  });

  it('assigns a ticket to a member and moves it to in_progress', async () => {
    const ticket = await createTicket(ownerA.accessToken, 'Assign me');
    const me = await request(server())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);

    const assigned = await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/assign`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ membershipId: me.body.membership.id })
      .expect(200);
    expect(assigned.body.assignedMembershipId).toBe(me.body.membership.id);
    expect(assigned.body.status).toBe('in_progress');
  });

  it('stores an attachment, returns the same bytes, and keeps the activity trail', async () => {
    const ticket = await createTicket(ownerA.accessToken, 'Attachment check');
    const body = Buffer.from('Order 4421 - delivery note\n', 'utf8');

    const uploaded = await request(server())
      .post(`/api/v1/tickets/${ticket.id}/attachments`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .attach('file', body, 'delivery-note.txt')
      .expect(201);
    expect(uploaded.body.originalName).toBe('delivery-note.txt');
    expect(uploaded.body.sizeBytes).toBe(body.byteLength);

    const list = await request(server())
      .get(`/api/v1/tickets/${ticket.id}/attachments`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);
    expect(list.body).toHaveLength(1);

    const download = await request(server())
      .get(`/api/v1/tickets/${ticket.id}/attachments/${list.body[0].id}/download`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect((download.body as Buffer).toString('utf8')).toBe(body.toString('utf8'));

    const activity = await request(server())
      .get(`/api/v1/tickets/${ticket.id}/activity`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);
    expect(activity.body.map((row: { action: string }) => row.action)).toContain('attachment_added');
    expect(activity.body[0].actorName).toBe('Owner');

    // Another organization cannot see the file or its metadata.
    await request(server())
      .get(`/api/v1/tickets/${ticket.id}/attachments`)
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(404);
    await request(server())
      .get(`/api/v1/tickets/${ticket.id}/attachments/${list.body[0].id}/download`)
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(404);
  });

  it('refuses a department that belongs to another organization', async () => {
    const otherDepartment = await request(server())
      .post('/api/v1/departments')
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .send({ name: 'Other org support' })
      .expect(201);

    await request(server())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({
        subject: 'Wrong department',
        description: 'Should not be created.',
        customerId,
        departmentId: otherDepartment.body.id
      })
      .expect(404);
  });
});
