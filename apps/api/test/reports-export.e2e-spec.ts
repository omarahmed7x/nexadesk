import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const password = 'Str0ngPassword!x';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
}

/**
 * The report exports (docs/07-api.md). A CSV that opens in Excel with Arabic names readable, whose
 * totals are the same numbers the screen shows, and which needs `reports.export` rather than
 * `reports.view`: reading a figure and taking a file of it are different rights in the catalogue.
 */
describe('Report exports (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let owner: Session;
  let viewer: Session;
  let created = 0;

  const server = () => app.getHttpServer();
  const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const lines = (body: string): string[] => body.replace(/^\uFEFF/, '').trim().split('\r\n');

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ send: async (message: MailMessage) => { sent.push(message); } })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();

    const email = `export-owner-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `export ${stamp}`, fullName: 'Owner', email, password })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    owner = (await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200)).body as Session;

    const customer = await request(server())
      .post('/api/v1/customers')
      .set(auth(owner))
      .send({ fullName: 'Export, Customer "Quoted"', email: `export-customer-${stamp}@example.test` })
      .expect(201);
    for (const priority of ['high', 'normal']) {
      await request(server())
        .post('/api/v1/tickets')
        .set(auth(owner))
        .send({ subject: `Export ticket ${priority}`, description: 'Counted by the export.', customerId: customer.body.id, priority })
        .expect(201);
      created += 1;
    }

    // A member who may read the reports but not take them out of the product.
    const role = await request(server())
      .post('/api/v1/roles')
      .set(auth(owner))
      .send({ name: `Report viewer ${stamp}`, permissionKeys: ['reports.view'] })
      .expect(201);
    const viewerEmail = `export-viewer-${stamp}@example.test`;
    await request(server()).post('/api/v1/invitations').set(auth(owner)).send({ email: viewerEmail, roleId: role.body.id }).expect(201);
    await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token: tokenFrom(viewerEmail, '/accept-invitation'), fullName: 'Viewer', password })
      .expect(201);
    viewer = (await request(server()).post('/api/v1/auth/login').send({ email: viewerEmail, password }).expect(200)).body as Session;
  }, 90_000);

  afterAll(async () => {
    await app.close();
  });

  it('downloads the ticket report as a CSV with a BOM, a header and the same total as the screen', async () => {
    const report = await request(server()).get('/api/v1/reports/tickets').set(auth(owner)).expect(200);
    const response = await request(server()).get('/api/v1/reports/tickets/export.csv').set(auth(owner)).expect(200);

    expect(response.headers['content-type']).toContain('text/csv');
    expect(response.headers['content-disposition']).toMatch(/attachment; filename="nexadesk-tickets-\d{4}-\d{2}-\d{2}\.csv"/);

    const body = response.text;
    // Excel on Windows reads a plain UTF-8 file as the system codepage; the BOM is what keeps
    // Arabic readable in it.
    expect(body.startsWith('\uFEFF')).toBe(true);
    const rows = lines(body);
    expect(rows[0]).toBe('day,created,resolved');
    expect(rows[1]).toBe(`ALL,${report.body.created},${report.body.resolved}`);
    expect(report.body.created).toBe(created);
    // One row per day that had activity, after the total row.
    expect(rows.length).toBe(2 + (report.body.byDay as unknown[]).length);
  });

  it('downloads the SLA report with one ALL row and one row per priority', async () => {
    const report = await request(server()).get('/api/v1/reports/sla').set(auth(owner)).expect(200);
    const response = await request(server()).get('/api/v1/reports/sla/export.csv').set(auth(owner)).expect(200);
    expect(response.headers['content-disposition']).toMatch(/nexadesk-sla-\d{4}-\d{2}-\d{2}\.csv/);

    const rows = lines(response.text);
    expect(rows[0]).toBe('priority,tracked,breached,compliance_percent');
    expect(rows[1]).toBe(`ALL,${report.body.tracked},${report.body.breached},${report.body.compliancePercent}`);
    expect(rows.length).toBe(2 + (report.body.byPriority as unknown[]).length);
  });

  it('refuses the export to a member who can read the report but not export it', async () => {
    await request(server()).get('/api/v1/reports/tickets').set(auth(viewer)).expect(200);
    const refused = await request(server()).get('/api/v1/reports/tickets/export.csv').set(auth(viewer)).expect(403);
    expect(refused.body.error.code).toBe('PERMISSION_DENIED');
  });

  it('refuses an unauthenticated download', async () => {
    await request(server()).get('/api/v1/reports/tickets/export.csv').expect(401);
  });
});
