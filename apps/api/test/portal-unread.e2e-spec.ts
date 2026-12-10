import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const ownerPassword = 'Str0ngPassword!x';
const portalPassword = 'PortalPass!2026';
const stamp = Date.now();
const ownerEmail = `unread-owner-${stamp}@example.test`;
const customerEmail = `unread-person-${stamp}@example.test`;

describe('portal ticket unread marker (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let staffToken: string;
  let portalToken: string;
  let customerId: string;
  let ticketId: string;

  const server = () => app.getHttpServer();
  const inviteToken = (): string => {
    const mail = [...sent].reverse().find((message) => message.to === customerEmail);
    const match = /\/portal\/accept\?token=([A-Za-z0-9_-]+)/.exec(mail?.text ?? '');
    if (!match) throw new Error('no invite token');
    return match[1] as string;
  };
  const unreadOf = async (): Promise<boolean> => {
    const list = await request(server()).get('/api/v1/portal/tickets').set('Authorization', `Bearer ${portalToken}`).expect(200);
    const row = (list.body as Array<{ id: string; unread: boolean }>).find((item) => item.id === ticketId);
    if (!row) throw new Error('ticket not in the portal list');
    return row.unread;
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

    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `Portal Unread ${stamp}`, fullName: 'Owner', email: ownerEmail, password: ownerPassword })
      .expect(201);
    const verify = /\/verify-email\?token=([A-Za-z0-9_-]+)/.exec(sent.find((message) => message.to === ownerEmail)?.text ?? '');
    await request(server()).post('/api/v1/auth/verify-email').send({ token: verify?.[1] }).expect(200);
    staffToken = (await request(server()).post('/api/v1/auth/login').send({ email: ownerEmail, password: ownerPassword }).expect(200)).body.accessToken as string;

    const customer = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ fullName: 'Unread Person', email: customerEmail })
      .expect(201);
    customerId = customer.body.id as string;
    await request(server()).post(`/api/v1/customers/${customerId}/portal/invite`).set('Authorization', `Bearer ${staffToken}`).expect(200);
    await request(server()).post('/api/v1/portal/accept').send({ token: inviteToken(), password: portalPassword }).expect(200);
    portalToken = (await request(server()).post('/api/v1/portal/login').send({ email: customerEmail, password: portalPassword }).expect(200)).body.accessToken as string;

    const created = await request(server())
      .post('/api/v1/portal/tickets')
      .set('Authorization', `Bearer ${portalToken}`)
      .send({ subject: 'Unread marker check', description: 'The printer is making a strange noise.' })
      .expect(201);
    ticketId = created.body.id as string;
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('a fresh ticket is not unread for the customer who wrote it', async () => {
    expect(await unreadOf()).toBe(false);
  });

  it('a team reply marks it unread, and opening it clears the mark', async () => {
    await request(server())
      .post(`/api/v1/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ body: 'We are sending a technician tomorrow morning.' })
      .expect(201);
    expect(await unreadOf()).toBe(true);

    const detail = await request(server()).get(`/api/v1/portal/tickets/${ticketId}`).set('Authorization', `Bearer ${portalToken}`).expect(200);
    expect(JSON.stringify(detail.body.messages)).toContain('technician tomorrow morning');
    expect(await unreadOf()).toBe(false);
  });

  it('an internal note never counts as unread, and a customer reply does not mark their own ticket', async () => {
    await request(server())
      .post(`/api/v1/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ body: 'Internal: check the warranty before the visit.', isInternal: true })
      .expect(201);
    expect(await unreadOf()).toBe(false);

    await request(server())
      .post(`/api/v1/portal/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${portalToken}`)
      .send({ body: 'Tomorrow morning works, thank you.' })
      .expect(201);
    expect(await unreadOf()).toBe(false);
  });

  it('a second team reply counts again', async () => {
    await request(server())
      .post(`/api/v1/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ body: 'The technician will call before arriving.' })
      .expect(201);
    expect(await unreadOf()).toBe(true);
  });
});
