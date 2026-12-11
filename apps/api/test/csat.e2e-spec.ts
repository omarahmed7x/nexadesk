import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const password = 'Str0ngPassword!x';
const portalPassword = 'Portal-Pass-2026!';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
}

interface PortalLogin {
  accessToken: string;
  customer: { id: string; fullName: string };
}

/**
 * CSAT (docs/06 §6, CSAT-01..06). The rating is asked for on `resolved`, once per ticket, and
 * only the ticket's own customer can answer it. The dashboard reports the answers of the window.
 */
describe('Customer satisfaction (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let owner: Session;
  let customerId: string;
  let customerEmail: string;
  let ticketId: string;
  let portal: PortalLogin;

  const server = () => app.getHttpServer();
  const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const rateLink = (): string => {
    const mail = [...sent].reverse().find((message) => message.to === customerEmail && message.subject.includes('قيّم'));
    const match = /\/portal\/rate\?token=([A-Za-z0-9_-]+)/.exec(mail?.text ?? '');
    if (!match) throw new Error('no rating link was mailed');
    return match[1] as string;
  };
  const resolve = (version: number) =>
    request(server())
      .patch(`/api/v1/tickets/${ticketId}/status`)
      .set(auth(owner))
      .send({ status: 'resolved', version });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ send: async (message: MailMessage) => { sent.push(message); } })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();

    const email = `csat-owner-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `csat ${stamp}`, fullName: 'Owner', email, password })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    owner = (await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200)).body as Session;

    customerEmail = `csat-customer-${stamp}@example.test`;
    const customer = await request(server())
      .post('/api/v1/customers')
      .set(auth(owner))
      .send({ fullName: 'Satisfied Customer', email: customerEmail })
      .expect(201);
    customerId = customer.body.id as string;

    const ticket = await request(server())
      .post('/api/v1/tickets')
      .set(auth(owner))
      .send({ subject: 'Rate this one', description: 'It gets resolved and rated.', customerId })
      .expect(201);
    ticketId = ticket.body.id as string;

    // A public reply first: the state machine refuses a resolve without one.
    await request(server())
      .post(`/api/v1/tickets/${ticketId}/messages`)
      .set(auth(owner))
      .send({ body: 'Fixed the invoice total, please check.', isInternal: false })
      .expect(201);

    await request(server()).post(`/api/v1/customers/${customerId}/portal/invite`).set(auth(owner)).expect(200);
    await request(server()).post('/api/v1/portal/accept').send({ token: tokenFrom(customerEmail, '/portal/accept'), password: portalPassword }).expect(200);
    portal = (await request(server()).post('/api/v1/portal/login').send({ email: customerEmail, password: portalPassword }).expect(200)).body as PortalLogin;
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  it('asks for a rating when the ticket is resolved, with a link the customer can use', async () => {
    const current = await request(server()).get(`/api/v1/tickets/${ticketId}`).set(auth(owner)).expect(200);
    await resolve(current.body.version as number).expect(200);

    const mail = sent.filter((message) => message.to === customerEmail && message.subject.includes('قيّم'));
    expect(mail).toHaveLength(1);
    expect(mail[0]?.text).toContain('من ١ لـ٥');
    expect(rateLink()).toBeTruthy();

    const state = await request(server()).get(`/api/v1/portal/tickets/${ticketId}/rating`).set({ Authorization: `Bearer ${portal.accessToken}` }).expect(200);
    expect(state.body).toMatchObject({ ticketId, rating: null, canRate: true });
  });

  it('accepts one rating from the ticket’s own customer', async () => {
    const response = await request(server())
      .post(`/api/v1/portal/tickets/${ticketId}/rate`)
      .set({ Authorization: `Bearer ${portal.accessToken}` })
      .send({ rating: 5, comment: 'سرعة في الرد' })
      .expect(201);
    expect(response.body).toMatchObject({ rating: 5, comment: 'سرعة في الرد', canRate: false });
    expect(response.body.submittedAt).toBeTruthy();
  });

  it('refuses a second rating for the same ticket', async () => {
    const refused = await request(server())
      .post(`/api/v1/portal/tickets/${ticketId}/rate`)
      .set({ Authorization: `Bearer ${portal.accessToken}` })
      .send({ rating: 1 })
      .expect(409);
    expect(refused.body.error.code).toBe('CSAT_ALREADY_RATED');
  });

  it('refuses a rating outside 1..5', async () => {
    const other = await request(server())
      .post('/api/v1/tickets')
      .set(auth(owner))
      .send({ subject: 'Out of range', description: 'Rating 9 is not a rating.', customerId })
      .expect(201);
    await request(server())
      .post(`/api/v1/tickets/${other.body.id}/messages`)
      .set(auth(owner))
      .send({ body: 'Done.', isInternal: false })
      .expect(201);
    await request(server()).patch(`/api/v1/tickets/${other.body.id}/status`).set(auth(owner)).send({ status: 'resolved', version: other.body.version }).expect(200);

    await request(server())
      .post(`/api/v1/portal/tickets/${other.body.id}/rate`)
      .set({ Authorization: `Bearer ${portal.accessToken}` })
      .send({ rating: 9 })
      .expect(400);
  });

  it('never lets a customer rate a ticket that is not theirs', async () => {
    const otherEmail = `csat-other-${stamp}@example.test`;
    const otherCustomer = await request(server())
      .post('/api/v1/customers')
      .set(auth(owner))
      .send({ fullName: 'Other Customer', email: otherEmail })
      .expect(201);
    await request(server()).post(`/api/v1/customers/${otherCustomer.body.id}/portal/invite`).set(auth(owner)).expect(200);
    await request(server()).post('/api/v1/portal/accept').send({ token: tokenFrom(otherEmail, '/portal/accept'), password: portalPassword }).expect(200);
    const otherPortal = (await request(server()).post('/api/v1/portal/login').send({ email: otherEmail, password: portalPassword }).expect(200)).body as PortalLogin;

    await request(server())
      .post(`/api/v1/portal/tickets/${ticketId}/rate`)
      .set({ Authorization: `Bearer ${otherPortal.accessToken}` })
      .send({ rating: 1 })
      .expect(404);
    await request(server())
      .get(`/api/v1/portal/tickets/${ticketId}/rating`)
      .set({ Authorization: `Bearer ${otherPortal.accessToken}` })
      .expect(404);
  });

  it('reports the answers on the dashboard', async () => {
    const summary = await request(server()).get('/api/v1/dashboard/summary').set(auth(owner)).expect(200);
    expect(summary.body.csat).toEqual({ responses: 1, average: 5, satisfactionPercent: 100 });
  });
});
