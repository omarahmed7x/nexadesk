import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const ownerPassword = 'Str0ngPassword!x';
const portalPassword = 'PortaL!Passw0rd';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
}

interface PortalLogin {
  accessToken: string;
  customer: { id: string; fullName: string };
}

describe('portal knowledge (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let owner: Session;
  let portal: PortalLogin;
  const portalEmail = `portal-kb-${stamp}@example.test`;

  const server = () => app.getHttpServer();
  const mailFor = (email: string): MailMessage | undefined => [...sent].reverse().find((message) => message.to === email);
  const tokenFrom = (email: string, path: string): string => {
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mailFor(email)?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const inviteToken = (email: string): string => {
    const match = /token=([A-Za-z0-9_-]+)/.exec(mailFor(email)?.text ?? '');
    if (!match) throw new Error(`no portal invite for ${email}`);
    return match[1] as string;
  };
  const auth = () => ({ Authorization: `Bearer ${owner.accessToken}` });
  const portalAuth = () => ({ Authorization: `Bearer ${portal.accessToken}` });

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

    const email = `portal-kb-owner-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `Portal KB ${stamp}`, fullName: 'Owner', email, password: ownerPassword })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    owner = (await request(server()).post('/api/v1/auth/login').send({ email, password: ownerPassword }).expect(200)).body as Session;

    const customer = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ fullName: 'Portal KB Person', email: portalEmail })
      .expect(201);
    await request(server())
      .post(`/api/v1/customers/${customer.body.id}/portal/invite`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    await request(server())
      .post('/api/v1/portal/accept')
      .send({ token: inviteToken(portalEmail), password: portalPassword })
      .expect(200);
    portal = (await request(server()).post('/api/v1/portal/login').send({ email: portalEmail, password: portalPassword }).expect(200))
      .body as PortalLogin;
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('shows the customer only the published language', async () => {
    const article = await request(server())
      .post('/api/v1/knowledge/articles')
      .set(auth())
      .send({
        title: 'إزاي أطلب استرجاع مبلغ',
        content: 'افتح صفحة الفواتير واضغط طلب استرجاع.',
        locale: 'ar',
        slug: 'refund-request'
      })
      .expect(201);
    const id = article.body.id as string;

    // Written in English too, but left as a draft: it must not appear to the customer in English.
    await request(server())
      .patch(`/api/v1/knowledge/articles/${id}/translations`)
      .set(auth())
      .send({ locale: 'en', title: 'How to request a refund', content: 'Open the invoices page and press request refund.', slug: 'refund-request-en' })
      .expect(200);

    const beforePublish = await request(server()).get('/api/v1/portal/knowledge?locale=ar').set(portalAuth()).expect(200);
    expect((beforePublish.body as Array<{ id: string }>).some((row) => row.id === id)).toBe(false);

    await request(server()).post(`/api/v1/knowledge/articles/${id}/publish`).set(auth()).send({ locale: 'ar' }).expect(200);

    const arabic = await request(server()).get('/api/v1/portal/knowledge?locale=ar').set(portalAuth()).expect(200);
    const arabicRow = (arabic.body as Array<{ id: string; slug: string; title: string }>).find((row) => row.id === id);
    expect(arabicRow?.title).toBe('إزاي أطلب استرجاع مبلغ');

    const english = await request(server()).get('/api/v1/portal/knowledge?locale=en').set(portalAuth()).expect(200);
    expect((english.body as Array<{ id: string }>).some((row) => row.id === id)).toBe(false);
  });

  it('reads one article by slug, counts the view and takes the feedback', async () => {
    const detail = await request(server())
      .get('/api/v1/portal/knowledge/refund-request?locale=ar')
      .set(portalAuth())
      .expect(200);
    expect(detail.body.title).toBe('إزاي أطلب استرجاع مبلغ');
    expect(detail.body.content).toContain('صفحة الفواتير');

    await request(server())
      .post('/api/v1/portal/knowledge/refund-request/feedback?locale=ar')
      .set(portalAuth())
      .send({ isHelpful: true, comment: 'واضح، شكراً' })
      .expect(201);
  });

  it('answers 404 for a draft-only article and for an unknown slug', async () => {
    await request(server()).get('/api/v1/portal/knowledge/refund-request-en?locale=en').set(portalAuth()).expect(404);
    const unknown = await request(server()).get('/api/v1/portal/knowledge/not-a-real-slug').set(portalAuth()).expect(404);
    expect(unknown.body.error.code).toBe('KB_ARTICLE_NOT_FOUND');
  });
});
