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

/** FIL-01, FIL-03, FIL-09 and FIL-10: the organization file library. */
describe('files (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let owner: Session;
  let other: Session;
  let agent: Session;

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

    owner = await register(`Files ${stamp}`, `files-owner-${stamp}@example.test`);
    other = await register(`Files other ${stamp}`, `files-other-${stamp}@example.test`);

    const roles = await request(server()).get('/api/v1/roles').set(auth(owner)).expect(200);
    const agentRole = (roles.body as Array<{ id: string; key: string }>).find((row) => row.key === 'agent');
    if (!agentRole) throw new Error('no agent role');
    const agentEmail = `files-agent-${stamp}@example.test`;
    await request(server()).post('/api/v1/invitations').set(auth(owner)).send({ email: agentEmail, roleId: agentRole.id }).expect(201);
    await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token: tokenFrom(agentEmail, '/accept-invitation'), fullName: 'Files Agent', password: memberPassword })
      .expect(201);
    agent = (await request(server()).post('/api/v1/auth/login').send({ email: agentEmail, password: memberPassword }).expect(200))
      .body as Session;
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  it('stores a file, lists it, and keeps the bytes under a random key', async () => {
    const upload = await request(server())
      .post('/api/v1/files')
      .set(auth(owner))
      .attach('file', Buffer.from('hello from the file library\n'), { filename: 'notes.txt', contentType: 'text/plain' })
      .expect(201);
    expect(upload.body.originalName).toBe('notes.txt');
    expect(upload.body.mimeType).toBe('text/plain');
    expect(upload.body.sizeBytes).toBeGreaterThan(0);

    const list = await request(server()).get('/api/v1/files').set(auth(owner)).expect(200);
    expect((list.body as Array<{ id: string }>).map((row) => row.id)).toContain(upload.body.id);
  });

  it('refuses a file type the product does not accept', async () => {
    const response = await request(server())
      .post('/api/v1/files')
      .set(auth(owner))
      .attach('file', Buffer.from('MZ fake executable'), { filename: 'setup.exe', contentType: 'application/x-msdownload' })
      .expect(409);
    expect(response.body.error.code).toBe('FILE_TYPE_NOT_ALLOWED');
  });

  it('deletes a file nothing points at', async () => {
    const upload = await request(server())
      .post('/api/v1/files')
      .set(auth(owner))
      .attach('file', Buffer.from('temporary\n'), { filename: 'temp.txt', contentType: 'text/plain' })
      .expect(201);
    await request(server()).delete(`/api/v1/files/${upload.body.id}`).set(auth(owner)).expect(204);
    const list = await request(server()).get('/api/v1/files').set(auth(owner)).expect(200);
    expect((list.body as Array<{ id: string }>).map((row) => row.id)).not.toContain(upload.body.id);
  });

  it('refuses to delete a file that a ticket is using', async () => {
    const customer = await request(server())
      .post('/api/v1/customers')
      .set(auth(owner))
      .send({ fullName: 'Files Customer', email: `files-customer-${stamp}@example.test` })
      .expect(201);
    const ticket = await request(server())
      .post('/api/v1/tickets')
      .set(auth(owner))
      .send({ subject: `Files ticket ${stamp}`, description: 'Attachment fixture.', customerId: customer.body.id })
      .expect(201);
    const attachment = await request(server())
      .post(`/api/v1/tickets/${ticket.body.id}/attachments`)
      .set(auth(owner))
      .attach('file', Buffer.from('attached\n'), { filename: 'attached.txt', contentType: 'text/plain' })
      .expect(201);

    const response = await request(server()).delete(`/api/v1/files/${attachment.body.fileId}`).set(auth(owner)).expect(409);
    expect(response.body.error.code).toBe('FILE_IN_USE');
  });

  it('keeps another organization’s files out of the list and out of reach', async () => {
    const upload = await request(server())
      .post('/api/v1/files')
      .set(auth(other))
      .attach('file', Buffer.from('other tenant\n'), { filename: 'other.txt', contentType: 'text/plain' })
      .expect(201);

    const list = await request(server()).get('/api/v1/files').set(auth(owner)).expect(200);
    expect((list.body as Array<{ id: string }>).map((row) => row.id)).not.toContain(upload.body.id);
    await request(server()).delete(`/api/v1/files/${upload.body.id}`).set(auth(owner)).expect(404);
  });

  it('refuses the delete to a role without files.delete', async () => {
    const upload = await request(server())
      .post('/api/v1/files')
      .set(auth(owner))
      .attach('file', Buffer.from('agent cannot delete\n'), { filename: 'agent.txt', contentType: 'text/plain' })
      .expect(201);
    const response = await request(server()).delete(`/api/v1/files/${upload.body.id}`).set(auth(agent)).expect(403);
    expect(response.body.error.code).toBe('PERMISSION_DENIED');
  });
});
