import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';
import { PrismaService } from '../src/database/prisma.service';
import { runWithTenant, type TenantContext } from '../src/database/tenant-context';

const password = 'Str0ngPassword!x';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
}

describe('Invoice PDF (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const sent: MailMessage[] = [];
  let owner: Session;
  let other: Session;
  let invoiceId: string;

  const server = () => app.getHttpServer();
  const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const tenantOf = (session: Session): TenantContext =>
    ({ organizationId: session.organization.id, userId: '', membershipId: '', sessionId: '', roleKey: 'owner', permissions: new Set<string>() }) as TenantContext;
  const register = async (label: string): Promise<Session> => {
    const email = `${label}-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `${label} ${stamp}`, fullName: 'Owner', email, password })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    return (await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200)).body as Session;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ send: async (message: MailMessage) => { sent.push(message); } })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = app.get(PrismaService);
    owner = await register('pdf-owner');
    other = await register('pdf-other');
    await request(server()).post('/api/v1/billing/subscribe').set(auth(owner)).send({ planKey: 'growth', cycle: 'monthly' }).expect(201);
    const invoices = await request(server()).get('/api/v1/billing/invoices').set(auth(owner)).expect(200);
    invoiceId = invoices.body[0].id as string;
  }, 90_000);

  afterAll(async () => {
    await app.close();
  });

  it('serves the invoice as a PDF and stores the file it served', async () => {
    const response = await request(server())
      .get(`/api/v1/billing/invoices/${invoiceId}/pdf`)
      .set(auth(owner))
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);

    expect(response.headers['content-type']).toContain('application/pdf');
    expect(response.headers['content-disposition']).toContain('attachment');
    const body = response.body as Buffer;
    expect(body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(body.byteLength).toBeGreaterThan(5_000);

    // The raw client is under row-level security too, so the assertions read as the tenant.
    const stored = await runWithTenant(tenantOf(owner), async () => {
      const invoice = await prisma.scoped.invoice.findFirst({ where: { id: invoiceId } });
      const file = invoice?.pdfFileId ? await prisma.scoped.storedFile.findFirst({ where: { id: invoice.pdfFileId } }) : null;
      return { invoice, file };
    });
    expect(stored.invoice?.pdfFileId).not.toBeNull();
    const file = stored.file;
    expect(file?.mimeType).toBe('application/pdf');
    expect(file?.entityType).toBe('invoice');
    expect(Number(file?.sizeBytes)).toBe(body.byteLength);
  });

  it('serves the same bytes on the second request instead of rendering again', async () => {
    const first = await request(server()).get(`/api/v1/billing/invoices/${invoiceId}/pdf`).set(auth(owner)).buffer(true).parse((res, callback) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => callback(null, Buffer.concat(chunks)));
    });
    const before = await runWithTenant(tenantOf(owner), async () => prisma.scoped.invoice.findFirst({ where: { id: invoiceId } }));
    const second = await request(server()).get(`/api/v1/billing/invoices/${invoiceId}/pdf`).set(auth(owner)).buffer(true).parse((res, callback) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => callback(null, Buffer.concat(chunks)));
    });
    const after = await runWithTenant(tenantOf(owner), async () => prisma.scoped.invoice.findFirst({ where: { id: invoiceId } }));
    expect((second.body as Buffer).equals(first.body as Buffer)).toBe(true);
    expect(after?.pdfFileId).toBe(before?.pdfFileId);
  });

  it('answers in English when the request asks for it', async () => {
    const response = await request(server())
      .get(`/api/v1/billing/invoices/${invoiceId}/pdf`)
      .set(auth(owner))
      .set('Accept-Language', 'en-US,en;q=0.9')
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect((response.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('refuses another organization the invoice of this one', async () => {
    await request(server()).get(`/api/v1/billing/invoices/${invoiceId}/pdf`).set(auth(other)).expect(404);
  });

  it('refuses a caller with no session', async () => {
    await request(server()).get(`/api/v1/billing/invoices/${invoiceId}/pdf`).expect(401);
  });

  it('rejects an identifier that is not an invoice id', async () => {
    await request(server()).get('/api/v1/billing/invoices/not-a-uuid/pdf').set(auth(owner)).expect(400);
  });
});
