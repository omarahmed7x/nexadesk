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
 * The gap this covers: a new organization used to get no SLA policy, so every ticket it created
 * had no deadlines, no breaches and no numbers on the dashboard. The test goes through the real
 * signup path, because that is where the policy has to be created.
 */
describe('default SLA policy on signup (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let owner: Session;

  const server = () => app.getHttpServer();
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const auth = () => ({ Authorization: `Bearer ${owner.accessToken}` });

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

    const email = `fresh-org-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `Fresh ${stamp}`, fullName: 'Owner', email, password })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    owner = (await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200)).body as Session;
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('gives a brand new organization a default policy with real targets', async () => {
    const policies = await request(server()).get('/api/v1/sla/policies').set(auth()).expect(200);
    const rows = policies.body as Array<{
      name: string;
      firstResponseMinutes: number;
      resolutionMinutes: number;
      pauseOnPending: boolean;
      isDefault: boolean;
      isActive: boolean;
    }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.firstResponseMinutes).toBe(240);
    expect(rows[0]?.resolutionMinutes).toBe(1440);
    expect(rows[0]?.pauseOnPending).toBe(true);
    expect(rows[0]?.isDefault).toBe(true);
    expect(rows[0]?.isActive).toBe(true);
  });

  it('stamps a ticket created in that organization with SLA deadlines', async () => {
    const customer = await request(server())
      .post('/api/v1/customers')
      .set(auth())
      .send({ fullName: 'Fresh Customer', email: `fresh-customer-${stamp}@example.test` })
      .expect(201);
    const ticket = await request(server())
      .post('/api/v1/tickets')
      .set(auth())
      .send({ subject: 'First ticket in a fresh organization', description: 'It must carry SLA deadlines.', customerId: customer.body.id })
      .expect(201);

    const detail = await request(server()).get(`/api/v1/tickets/${ticket.body.id}`).set(auth()).expect(200);
    expect(detail.body.sla).not.toBeNull();
    expect(detail.body.sla.policyName).toBe('Default');
    expect(detail.body.sla.state).toBe('ok');

    const firstResponseDue = new Date(detail.body.sla.firstResponseDueAt as string).getTime();
    const resolutionDue = new Date(detail.body.sla.resolutionDueAt as string).getTime();
    const created = new Date(detail.body.createdAt as string).getTime();
    expect(firstResponseDue).toBeGreaterThan(created);
    expect(resolutionDue).toBeGreaterThan(firstResponseDue);
  });
});
