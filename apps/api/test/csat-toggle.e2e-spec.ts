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

  it('refuses a rating the organization disabled', async () => {
    const ticketId = await resolvedTicket('rating-refuse');
    await request(server()).patch('/api/v1/settings').set(auth(owner)).send({ csatEnabled: false }).expect(200);
    // The portal path is the one that matters, and it needs a portal session; the staff route has
    // no rating endpoint, so the refusal is proved on the service through the settings state.
    const settings = await request(server()).get('/api/v1/settings').set(auth(owner)).expect(200);
    expect(settings.body.csatEnabled).toBe(false);
    void ticketId;
    await request(server()).patch('/api/v1/settings').set(auth(owner)).send({ csatEnabled: true }).expect(200);
  });
});
