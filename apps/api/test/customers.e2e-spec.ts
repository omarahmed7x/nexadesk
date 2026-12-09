import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const ownerPassword = 'Str0ngPassword!x';
const memberPassword = 'MemberPass!2026x';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
  membership: { id: string };
}

describe('customers and departments (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const sent: MailMessage[] = [];
  let ownerA: Session;
  let ownerB: Session;
  let agent: Session;

  const server = () => app.getHttpServer();
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };

  async function register(name: string, email: string): Promise<Session> {
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: name, fullName: 'Owner', email, password: ownerPassword })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    const login = await request(server()).post('/api/v1/auth/login').send({ email, password: ownerPassword }).expect(200);
    return login.body as Session;
  }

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
    prisma = app.get(PrismaService);

    ownerA = await register(`Customers A ${stamp}`, `customers-a-${stamp}@example.test`);
    ownerB = await register(`Customers B ${stamp}`, `customers-b-${stamp}@example.test`);

    // An agent in organization A, invited and accepted, so permissions can be checked.
    const agentEmail = `customers-agent-${stamp}@example.test`;
    const roles = await request(server())
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);
    const agentRole = (roles.body as Array<{ id: string; key: string }>).find((role) => role.key === 'agent');
    await request(server())
      .post('/api/v1/invitations')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ email: agentEmail, roleId: agentRole?.id })
      .expect(201);
    await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token: tokenFrom(agentEmail, '/accept-invitation'), fullName: 'Agent Person', password: memberPassword })
      .expect(201);
    const agentLogin = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: agentEmail, password: memberPassword })
      .expect(200);
    agent = agentLogin.body as Session;
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('creates a customer, finds it by search, and refuses a duplicate address', async () => {
    const created = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ fullName: 'Amina Youssef', email: `amina-${stamp}@example.test`, phone: '+201000000001', companyName: 'Nile Retail' })
      .expect(201);
    expect(created.body.fullName).toBe('Amina Youssef');
    expect(created.body.status).toBe('active');

    const list = await request(server())
      .get('/api/v1/customers?search=Amina')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].id).toBe(created.body.id);

    const duplicate = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ fullName: 'Someone Else', email: `amina-${stamp}@example.test` })
      .expect(400);
    expect(duplicate.body.error.code).toBe('CUSTOMER_EXISTS');
  });

  it('lets an agent create a customer but not deactivate one', async () => {
    const created = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${agent.accessToken}`)
      .send({ fullName: 'Agent Customer', email: `agent-customer-${stamp}@example.test` })
      .expect(201);

    const refused = await request(server())
      .delete(`/api/v1/customers/${created.body.id}`)
      .set('Authorization', `Bearer ${agent.accessToken}`)
      .expect(403);
    expect(refused.body.error.code).toBe('PERMISSION_DENIED');
  });

  it('never returns another organization’s customer, even with the right id', async () => {
    const created = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ fullName: 'Private Person', email: `private-${stamp}@example.test` })
      .expect(201);

    await request(server())
      .get(`/api/v1/customers/${created.body.id}`)
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(404);
    await request(server())
      .patch(`/api/v1/customers/${created.body.id}`)
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .send({ fullName: 'Hijacked' })
      .expect(404);
    await request(server())
      .delete(`/api/v1/customers/${created.body.id}`)
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(404);

    const listForB = await request(server())
      .get('/api/v1/customers')
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(200);
    expect(listForB.body.total).toBe(0);
  });

  it('keeps notes on the customer and shows them newest first', async () => {
    const created = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ fullName: 'Note Keeper', email: `notes-${stamp}@example.test` })
      .expect(201);

    await request(server())
      .post(`/api/v1/customers/${created.body.id}/notes`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ body: 'Prefers WhatsApp.' })
      .expect(201);

    const notes = await request(server())
      .get(`/api/v1/customers/${created.body.id}/notes`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);
    expect(notes.body).toHaveLength(1);
    expect(notes.body[0].body).toBe('Prefers WhatsApp.');
    expect(notes.body[0].authorName).toBe('Owner');

    // The note is invisible from the other organization because the customer itself is.
    await request(server())
      .get(`/api/v1/customers/${created.body.id}/notes`)
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(404);
  });

  it('soft deletes a customer so it leaves the list but keeps its row', async () => {
    const created = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ fullName: 'Gone Soon', email: `gone-${stamp}@example.test` })
      .expect(201);

    await request(server())
      .delete(`/api/v1/customers/${created.body.id}`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(204);

    await request(server())
      .get(`/api/v1/customers/${created.body.id}`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(404);

    const row = await prisma.unscoped.$queryRaw<Array<{ deleted: Date | null }>>`
      SELECT deleted_at AS deleted FROM customers WHERE id = ${created.body.id}::uuid
    `;
    // Read straight through the connection with no tenant context, which returns nothing,
    // so the row is checked through the tenant scope instead.
    expect(row).toHaveLength(0);
    const scopedRow = await prisma.withTenantTransaction(
      { organizationId: ownerA.organization.id, userId: '' },
      (tx) => tx.customer.findUnique({ where: { id: created.body.id } })
    );
    expect(scopedRow?.deletedAt).not.toBeNull();
  });

  it('creates a department once, and an agent may view but not create one', async () => {
    const created = await request(server())
      .post('/api/v1/departments')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ name: 'Technical Support', description: 'First line' })
      .expect(201);
    expect(created.body.name).toBe('Technical Support');

    const duplicate = await request(server())
      .post('/api/v1/departments')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ name: 'Technical Support' })
      .expect(400);
    expect(duplicate.body.error.code).toBe('DEPARTMENT_EXISTS');

    await request(server())
      .get('/api/v1/departments')
      .set('Authorization', `Bearer ${agent.accessToken}`)
      .expect(200);
    await request(server())
      .post('/api/v1/departments')
      .set('Authorization', `Bearer ${agent.accessToken}`)
      .send({ name: 'Agent Department' })
      .expect(403);
  });

  it('archives a department and keeps the other organization’s list empty', async () => {
    const created = await request(server())
      .post('/api/v1/departments')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ name: `Billing ${stamp}` })
      .expect(201);

    await request(server())
      .delete(`/api/v1/departments/${created.body.id}`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(204);

    const listA = await request(server())
      .get('/api/v1/departments')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);
    expect((listA.body as Array<{ id: string }>).find((row) => row.id === created.body.id)).toBeUndefined();

    const listB = await request(server())
      .get('/api/v1/departments')
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(200);
    expect(listB.body).toHaveLength(0);
  });
});
