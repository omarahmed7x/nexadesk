import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';
import { PrismaService } from '../src/database/prisma.service';
import { runWithTenant, type TenantContext } from '../src/database/tenant-context';

const ownerPassword = 'Str0ngPassword!x';
const stamp = Date.now();
const ownerEmail = `dash-owner-${stamp}@example.test`;

describe('dashboard summary (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let prisma: PrismaService;
  let accessToken: string;
  let customerId: string;
  let organizationId: string;

  const server = () => app.getHttpServer();
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token`);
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
    prisma = app.get(PrismaService);

    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `Dash ${stamp}`, fullName: 'Owner', email: ownerEmail, password: ownerPassword })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(ownerEmail, '/verify-email') }).expect(200);
    const login = await request(server()).post('/api/v1/auth/login').send({ email: ownerEmail, password: ownerPassword }).expect(200);
    accessToken = login.body.accessToken as string;
    organizationId = login.body.organization.id as string;

    // Signup created the default policy; the dashboard numbers only need short targets on it.
    await runWithTenant({ organizationId, userId: '', membershipId: '', sessionId: '', roleKey: 'owner', permissions: new Set<string>() } as TenantContext, async () => {
      const seeded = await prisma.scoped.slaPolicy.findFirst({ where: { organizationId, priority: 'normal' } });
      if (!seeded) throw new Error('signup did not create the default SLA policy');
      await prisma.scoped.slaPolicy.update({ where: { id: seeded.id }, data: { firstResponseMinutes: 60, resolutionMinutes: 240 } });
    });

    const customer = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ fullName: 'Dash Customer', email: `dash-customer-${stamp}@example.test` })
      .expect(201);
    customerId = customer.body.id as string;

    for (const [index, priority] of ['low', 'normal', 'urgent'].entries()) {
      await request(server())
        .post('/api/v1/tickets')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ subject: `Dashboard ticket ${index}`, description: 'Checking the counters.', customerId, priority })
        .expect(201);
    }
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('counts what is open, what is resolved and what is breaching', async () => {
    const response = await request(server())
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    const body = response.body as {
      openTickets: number;
      resolvedToday: number;
      breachingNow: number;
      averageFirstResponseMinutes: number | null;
      byStatus: Array<{ status: string; count: number }>;
      recentActivity: Array<{ action: string; ticketNumber: string }>;
    };
    expect(body.openTickets).toBe(3);
    expect(body.resolvedToday).toBe(0);
    expect(body.breachingNow).toBe(0);
    // No reply yet, so there is no average to show rather than a zero pretending to be one.
    expect(body.averageFirstResponseMinutes).toBeNull();
    expect(body.byStatus.find((row) => row.status === 'open')?.count).toBe(3);
    expect(body.recentActivity.length).toBeGreaterThan(0);
    expect(body.recentActivity.every((row) => row.ticketNumber.includes('-'))).toBe(true);
  });

  it('moves the numbers when a ticket is answered and resolved', async () => {
    const list = await request(server()).get('/api/v1/tickets?limit=1').set('Authorization', `Bearer ${accessToken}`).expect(200);
    const ticket = (list.body as { items: Array<{ id: string; version: number }> }).items[0] as { id: string; version: number };
    await request(server())
      .post(`/api/v1/tickets/${ticket.id}/messages`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ body: 'On it now, thank you for the details.' })
      .expect(201);
    await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ status: 'resolved', version: ticket.version })
      .expect(200);

    const response = await request(server())
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    const body = response.body as { openTickets: number; resolvedToday: number; averageFirstResponseMinutes: number | null; byStatus: Array<{ status: string; count: number }> };
    expect(body.resolvedToday).toBe(1);
    expect(body.openTickets).toBe(2);
    expect(body.byStatus.find((row) => row.status === 'resolved')?.count).toBe(1);
    expect(body.averageFirstResponseMinutes).not.toBeNull();
  });
});
