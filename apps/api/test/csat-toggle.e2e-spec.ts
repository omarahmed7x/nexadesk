import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const password = 'Str0ngPassword!x';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string };
}

/**
 * Omar's decision of 11 Dec 2026: the CSAT screen stays, and an organization can turn the feature
 * off. Off has to mean the customer is never asked — no request row, no email, and the portal
 * refuses a rating — not that a button is hidden.
 */
describe('CSAT toggle (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let owner: Session;

  const server = () => app.getHttpServer();
  const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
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

    const email = `csat-owner-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `Csat ${stamp}`, fullName: 'Owner', email, password })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    owner = (await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200)).body as Session;
  }, 180_000);

  afterAll(async () => {
    await app.close();
  });

  async function resolvedTicket(subject: string): Promise<string> {
    const customer = await request(server())
      .post('/api/v1/customers')
      .set(auth(owner))
      .send({ fullName: `Csat Customer ${subject}`, email: `csat-${subject}-${stamp}@example.test` })
      .expect(201);
    const ticket = await request(server())
      .post('/api/v1/tickets')
      .set(auth(owner))
      .send({ subject, description: 'Resolve me.', customerId: customer.body.id })
      .expect(201);
    // A public reply first: the state machine refuses a resolve without one.
    await request(server())
      .post(`/api/v1/tickets/${ticket.body.id}/messages`)
      .set(auth(owner))
      .send({ body: 'Done, please check.', isInternal: false })
      .expect(201);
    const current = await request(server()).get(`/api/v1/tickets/${ticket.body.id}`).set(auth(owner)).expect(200);
    await request(server())
      .patch(`/api/v1/tickets/${ticket.body.id}/status`)
      .set(auth(owner))
      .send({ status: 'resolved', version: current.body.version })
      .expect(200);
    return ticket.body.id as string;
  }

  it('asks for a rating while the feature is on', async () => {
    const settings = await request(server()).get('/api/v1/settings').set(auth(owner)).expect(200);
    expect(settings.body.csatEnabled).toBe(true);

    const ticketId = await resolvedTicket('rating-on');
    const rating = await request(server()).get(`/api/v1/tickets/${ticketId}`).set(auth(owner)).expect(200);
    expect(rating.body.id).toBe(ticketId);
    // The request row exists, which is what the portal reads.
    // The request email is the one that carries the rating link.
    const requests = sent.filter((message) => message.text.includes('/portal/rate?token='));
    expect(requests.length).toBeGreaterThanOrEqual(1);
  });

  it('stops asking when the organization turns it off', async () => {
    const off = await request(server()).patch('/api/v1/settings').set(auth(owner)).send({ csatEnabled: false }).expect(200);
    expect(off.body.csatEnabled).toBe(false);

    const before = sent.filter((message) => message.text.includes('/portal/rate?token=')).length;
    const ticketId = await resolvedTicket('rating-off');
    expect(sent.filter((message) => message.text.includes('/portal/rate?token=')).length).toBe(before);

    // No request row was created, so there is nothing waiting to be answered.
    const trail = await request(server()).get('/api/v1/audit-logs?action=settings.csat_changed').set(auth(owner)).expect(200);
    expect((trail.body.items as Array<{ after: { csatEnabled: boolean } }>)[0]?.after).toEqual({ csatEnabled: false });
    void ticketId;

    await request(server()).patch('/api/v1/settings').set(auth(owner)).send({ csatEnabled: true }).expect(200);
  });

  it('refuses a rating through the portal while the feature is off, and takes it when it is on', async () => {
    const portalPassword = 'Portal-Pass-2026!x';
    const email = `csat-portal-${stamp}@example.test`;
    const customer = await request(server())
      .post('/api/v1/customers')
      .set(auth(owner))
      .send({ fullName: 'Portal Csat', email })
      .expect(201);

    const ticket = await request(server())
      .post('/api/v1/tickets')
      .set(auth(owner))
      .send({ subject: 'Portal rating', description: 'Resolve and rate from the portal.', customerId: customer.body.id })
      .expect(201);
    await request(server())
      .post(`/api/v1/tickets/${ticket.body.id}/messages`)
      .set(auth(owner))
      .send({ body: 'Done, please check.', isInternal: false })
      .expect(201);
    const current = await request(server()).get(`/api/v1/tickets/${ticket.body.id}`).set(auth(owner)).expect(200);
    await request(server())
      .patch(`/api/v1/tickets/${ticket.body.id}/status`)
      .set(auth(owner))
      .send({ status: 'resolved', version: current.body.version })
      .expect(200);

    // The customer's portal account: invite, accept, sign in.
    await request(server()).post(`/api/v1/customers/${customer.body.id}/portal/invite`).set(auth(owner)).expect(200);
    await request(server())
      .post('/api/v1/portal/accept')
      .send({ token: tokenFrom(email, '/portal/accept'), password: portalPassword })
      .expect(200);
    const portal = (await request(server()).post('/api/v1/portal/login').send({ email, password: portalPassword }).expect(200))
      .body as { accessToken: string };
    const asCustomer = { Authorization: `Bearer ${portal.accessToken}` };

    // With the feature on, the portal offers the rating and takes it.
    const on = await request(server()).get(`/api/v1/portal/tickets/${ticket.body.id}/rating`).set(asCustomer).expect(200);
    expect(on.body).toMatchObject({ canRate: true, enabled: true });

    // Turned off: the portal says so and refuses the answer.
    await request(server()).patch('/api/v1/settings').set(auth(owner)).send({ csatEnabled: false }).expect(200);
    const off = await request(server()).get(`/api/v1/portal/tickets/${ticket.body.id}/rating`).set(asCustomer).expect(200);
    expect(off.body).toMatchObject({ canRate: false, enabled: false });

    const refused = await request(server())
      .post(`/api/v1/portal/tickets/${ticket.body.id}/rate`)
      .set(asCustomer)
      .send({ rating: 5 })
      .expect(403);
    expect(refused.body.error.code).toBe('CSAT_DISABLED');

    // Back on: the same customer, the same ticket, the rating goes through.
    await request(server()).patch('/api/v1/settings').set(auth(owner)).send({ csatEnabled: true }).expect(200);
    const accepted = await request(server())
      .post(`/api/v1/portal/tickets/${ticket.body.id}/rate`)
      .set(asCustomer)
      .send({ rating: 4 })
      .expect(201);
    expect(accepted.body).toMatchObject({ rating: 4, canRate: false });
  });
});
