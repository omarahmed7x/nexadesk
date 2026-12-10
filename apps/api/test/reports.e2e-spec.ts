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

describe('Reports (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const sent: MailMessage[] = [];
  let owner: Session;
  let customerId: string;
  let other: Session;

  const server = () => app.getHttpServer();
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const registerOwner = async (label: string): Promise<Session> => {
    const email = `${label}-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `${label} ${stamp}`, fullName: 'Owner', email, password })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    return (await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200)).body as Session;
  };
  const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });
  const tenantOf = (): TenantContext => ({
    organizationId: owner.organization.id,
    userId: '',
    membershipId: '',
    sessionId: '',
    roleKey: 'owner',
    permissions: new Set<string>()
  });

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

    owner = await registerOwner('reports-owner');
    other = await registerOwner('reports-other');
    // Signup already created the organization's default policy; the report only needs short
    // targets, so the test tightens the existing policy instead of adding a second one.
    await runWithTenant(tenantOf(), async () => {
      const seeded = await prisma.scoped.slaPolicy.findFirst({ where: { organizationId: owner.organization.id, priority: 'normal' } });
      if (!seeded) throw new Error('signup did not create the default SLA policy');
      await prisma.scoped.slaPolicy.update({ where: { id: seeded.id }, data: { firstResponseMinutes: 60, resolutionMinutes: 240 } });
    });

    const customer = await request(server())
      .post('/api/v1/customers')
      .set(auth(owner))
      .send({ fullName: 'Report Customer', email: `report-customer-${stamp}@example.test` })
      .expect(201);
    customerId = customer.body.id as string;

    for (const priority of ['high', 'normal', 'low']) {
      await request(server())
        .post('/api/v1/tickets')
        .set(auth(owner))
        .send({ subject: `Report ticket ${priority}`, description: 'Counting this one.', customerId, priority })
        .expect(201);
    }
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('counts the tickets created in the window, by status, priority and day', async () => {
    const response = await request(server()).get('/api/v1/reports/tickets').set(auth(owner)).expect(200);
    expect(response.body.created).toBe(3);
    expect((response.body.byStatus as Array<{ status: string; count: number }>)[0]?.count).toBe(3);
    const priorities = (response.body.byPriority as Array<{ priority: string }>).map((row) => row.priority).sort();
    expect(priorities).toEqual(['high', 'low', 'normal']);
    expect((response.body.byDay as Array<{ created: number }>).reduce((total, row) => total + row.created, 0)).toBe(3);
  });

  it('counts an empty window as zero instead of failing', async () => {
    const response = await request(server())
      .get('/api/v1/reports/tickets?from=2020-01-01&to=2020-01-31')
      .set(auth(owner))
      .expect(200);
    expect(response.body.created).toBe(0);
    expect(response.body.byStatus).toEqual([]);
    expect(response.body.byDay).toEqual([]);
  });

  it('reports SLA compliance from the tracked rows and the breach log', async () => {
    // One ticket answered late, which the report has to count as a breach, and two on time.
    await runWithTenant(tenantOf(), async () => {
      const late = await prisma.scoped.slaTracking.findFirst({
        where: { organizationId: owner.organization.id },
        orderBy: { createdAt: 'asc' }
      });
      const ticketId = late?.ticketId as string;
      await prisma.scoped.slaTracking.update({
        where: { id: late?.id as string },
        data: { firstResponseAt: new Date((late?.firstResponseDueAt as Date).getTime() + 30 * 60_000) }
      });
      await prisma.scoped.slaBreach.create({
        data: {
          organizationId: owner.organization.id,
          ticketId,
          slaTrackingId: late?.id as string,
          breachType: 'first_response',
          dueAt: late?.firstResponseDueAt as Date,
          breachedAt: new Date(),
          minutesOver: 30,
          detectedBy: 'sweep'
        }
      });
    });

    const response = await request(server()).get('/api/v1/reports/sla').set(auth(owner)).expect(200);
    expect(response.body.tracked).toBe(3);
    expect(response.body.breached).toBe(1);
    expect(response.body.met).toBe(2);
    expect(response.body.compliancePercent).toBeCloseTo(66.7, 1);
    expect((response.body.breachesByType as Array<{ breachType: string; count: number }>)[0]).toEqual({
      breachType: 'first_response',
      count: 1
    });

    // The screen shows the totals next to the breach list, so they have to agree even when the
    // first-response timestamp looks on time: the breach row is the record that a deadline was
    // missed, and a report that said "0 breached" beside two breach rows would be lying.
    await runWithTenant(tenantOf(), async () => {
      const row = await prisma.scoped.slaTracking.findFirst({
        where: { organizationId: owner.organization.id },
        orderBy: { createdAt: 'asc' }
      });
      await prisma.scoped.slaTracking.update({
        where: { id: row?.id as string },
        data: { firstResponseAt: new Date((row?.firstResponseDueAt as Date).getTime() - 30 * 60_000) }
      });
    });
    const again = await request(server()).get('/api/v1/reports/sla').set(auth(owner)).expect(200);
    expect(again.body.breached).toBe(1);
    expect(again.body.met).toBe(2);
    expect(again.body.breachesByType[0].count).toBe(1);
  });

  it('never mixes two organizations in the same report', async () => {
    const mine = await request(server()).get('/api/v1/reports/tickets').set(auth(owner)).expect(200);
    const theirs = await request(server()).get('/api/v1/reports/tickets').set(auth(other)).expect(200);
    expect(mine.body.created).toBe(3);
    expect(theirs.body.created).toBe(0);
  });
});
