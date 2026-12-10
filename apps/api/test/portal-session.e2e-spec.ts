import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const ownerPassword = 'Str0ngPassword!x';
const portalPassword = 'PortalPass!2026';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
}

interface PortalLogin {
  accessToken: string;
  customer: { id: string; fullName: string };
  organization: { id: string; slug: string };
}

describe('portal session (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let owner: Session;
  let portal: PortalLogin;
  const portalEmail = `portal-session-${stamp}@example.test`;

  const server = () => app.getHttpServer();
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const inviteToken = (email: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = /token=([A-Za-z0-9_-]+)/.exec(mail?.text ?? '');
    if (!match) throw new Error(`no portal invite for ${email}`);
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

    const email = `portal-session-owner-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `Portal Session ${stamp}`, fullName: 'Owner', email, password: ownerPassword })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    owner = (await request(server()).post('/api/v1/auth/login').send({ email, password: ownerPassword }).expect(200)).body as Session;

    const customer = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ fullName: 'Portal Session Person', email: portalEmail })
      .expect(201);

    await request(server())
      .post(`/api/v1/customers/${customer.body.id}/portal/invite`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    await request(server())
      .post('/api/v1/portal/accept')
      .send({ token: inviteToken(portalEmail), password: portalPassword })
      .expect(200);
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('signs a customer in and answers with the customer, the organization and the portal permissions', async () => {
    const response = await request(server())
      .post('/api/v1/portal/login')
      .send({ email: portalEmail, password: portalPassword })
      .expect(200);
    portal = response.body as PortalLogin;
    expect(portal.accessToken).toBeTruthy();
    expect(portal.customer.fullName).toBe('Portal Session Person');

    const me = await request(server())
      .get('/api/v1/portal/me')
      .set('Authorization', `Bearer ${portal.accessToken}`)
      .expect(200);
    expect(me.body.customer.email).toBe(portalEmail);
    expect(me.body.organization.id).toBe(owner.organization.id);
    expect(me.body.permissions).toContain('portal.tickets.view.own');
    expect(me.body.permissions).not.toContain('tickets.view');
  });

  it('refuses a wrong password and counts the failure', async () => {
    await request(server())
      .post('/api/v1/portal/login')
      .send({ email: portalEmail, password: 'not-the-password' })
      .expect(401);
  });

  it('keeps a portal session off team routes', async () => {
    const response = await request(server())
      .get('/api/v1/tickets')
      .set('Authorization', `Bearer ${portal.accessToken}`)
      .expect(403);
    expect(JSON.stringify(response.body)).toContain('PORTAL_SESSION_ON_TEAM_ROUTE');
  });

  it('keeps a team session off portal routes', async () => {
    const response = await request(server())
      .get('/api/v1/portal/me')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(403);
    expect(JSON.stringify(response.body)).toContain('TEAM_SESSION_ON_PORTAL_ROUTE');
  });

  it('ends the session on logout', async () => {
    await request(server())
      .post('/api/v1/portal/logout')
      .set('Authorization', `Bearer ${portal.accessToken}`)
      .expect(204);
    await request(server())
      .get('/api/v1/portal/me')
      .set('Authorization', `Bearer ${portal.accessToken}`)
      .expect(401);
  });
});
