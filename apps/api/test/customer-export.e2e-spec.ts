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
}

/** CRM-07: the customer list as a CSV, filtered the same way the list is, isolated per tenant. */
describe('customer CSV export (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let owner: Session;
  let other: Session;
  let viewer: Session;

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

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ send: async (message: MailMessage) => { sent.push(message); } })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();

    owner = await register(`Export ${stamp}`, `export-owner-${stamp}@example.test`);
    other = await register(`Export other ${stamp}`, `export-other-${stamp}@example.test`);

    await request(server())
      .post('/api/v1/customers')
      .set(auth(owner))
      .send({ fullName: 'Active Customer', email: `active-${stamp}@example.test`, companyName: 'Acme' })
      .expect(201);
    const inactive = await request(server())
      .post('/api/v1/customers')
      .set(auth(owner))
      .send({ fullName: 'Inactive Customer', email: `inactive-${stamp}@example.test` })
      .expect(201);
    await request(server())
      .patch(`/api/v1/customers/${inactive.body.id}`)
      .set(auth(owner))
      .send({ status: 'inactive' })
      .expect(200);
    await request(server())
      .post('/api/v1/customers')
      .set(auth(owner))
      .send({ fullName: '=SUM(1+1) Customer', email: `formula-${stamp}@example.test` })
      .expect(201);

    // A member whose role may view customers but not export them.
    const viewerRole = await request(server())
      .post('/api/v1/roles')
      .set(auth(owner))
      .send({ name: `Customer viewer ${stamp}`, permissionKeys: ['customers.view'] })
      .expect(201);
    const viewerEmail = `customer-viewer-${stamp}@example.test`;
    await request(server()).post('/api/v1/invitations').set(auth(owner)).send({ email: viewerEmail, roleId: viewerRole.body.id }).expect(201);
    await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token: tokenFrom(viewerEmail, '/accept-invitation'), fullName: 'Viewer', password: memberPassword })
      .expect(201);
    viewer = (await request(server()).post('/api/v1/auth/login').send({ email: viewerEmail, password: memberPassword }).expect(200))
      .body as Session;
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  it('downloads the customers with a header row', async () => {
    const response = await request(server()).get('/api/v1/customers/export.csv').set(auth(owner)).expect(200);
    expect(response.headers['content-type']).toContain('text/csv');
    expect(response.text.charCodeAt(0)).toBe(0xfeff);
    expect(response.text).toContain('Name,Email,Phone,Company,Type,Status,Created at');
    expect(response.text).toContain('Active Customer');
    expect(response.text).toContain('Acme');
  });

  it('honours the status filter the list uses', async () => {
    const response = await request(server()).get('/api/v1/customers/export.csv?status=inactive').set(auth(owner)).expect(200);
    expect(response.text).toContain('Inactive Customer');
    expect(response.text).not.toContain('Active Customer');
  });

  it('never contains another organization’s customers', async () => {
    await request(server())
      .post('/api/v1/customers')
      .set(auth(other))
      .send({ fullName: 'Other Tenant Customer', email: `other-${stamp}@example.test` })
      .expect(201);
    const response = await request(server()).get('/api/v1/customers/export.csv').set(auth(owner)).expect(200);
    expect(response.text).not.toContain('Other Tenant Customer');
  });

  it('neutralises a name that a spreadsheet would treat as a formula', async () => {
    const response = await request(server()).get('/api/v1/customers/export.csv').set(auth(owner)).expect(200);
    expect(response.text).toContain("'=SUM(1+1) Customer");
  });

  it('refuses the export to a role without customers.export', async () => {
    const response = await request(server()).get('/api/v1/customers/export.csv').set(auth(viewer)).expect(403);
    expect(response.body.error.code).toBe('PERMISSION_DENIED');
  });
});
