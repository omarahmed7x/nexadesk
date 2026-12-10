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

describe('SLA policies (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const sent: MailMessage[] = [];
  let owner: Session;
  let policyId: string;
  let customerId: string;

  const server = () => app.getHttpServer();
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const tenantOf = (organizationId: string): TenantContext => ({
    organizationId,
    userId: '',
    membershipId: '',
    sessionId: '',
    roleKey: 'owner',
    permissions: new Set<string>()
  });
  const trackingOf = async (ticketId: string) =>
    runWithTenant(tenantOf(owner.organization.id), async () =>
      prisma.scoped.slaTracking.findFirst({ where: { ticketId } })
    );

  /** Registers, verifies and logs in an owner of a fresh organization. */
  const registerOwner = async (label: string): Promise<Session> => {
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

    owner = await registerOwner('policies-owner');

    // Onboarding writes the default policy; the test tightens that row's targets and keeps its id.
    const policy = await runWithTenant(tenantOf(owner.organization.id), async () => {
      const seeded = await prisma.scoped.slaPolicy.findFirst({ where: { organizationId: owner.organization.id, priority: 'normal' } });
      if (!seeded) throw new Error('signup did not create the default SLA policy');
      return prisma.scoped.slaPolicy.update({ where: { id: seeded.id }, data: { firstResponseMinutes: 60, resolutionMinutes: 240 } });
    });
    policyId = policy.id;

    const customer = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ fullName: 'Policy Customer', email: `policy-customer-${stamp}@example.test` })
      .expect(201);
    customerId = customer.body.id as string;
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('lists the organization policies with their targets', async () => {
    const response = await request(server())
      .get('/api/v1/sla/policies')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const rows = response.body as Array<{ id: string; firstResponseMinutes: number; resolutionMinutes: number; isDefault: boolean }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(policyId);
    expect(rows[0]?.firstResponseMinutes).toBe(60);
    expect(rows[0]?.resolutionMinutes).toBe(240);
    expect(rows[0]?.isDefault).toBe(true);
  });

  it('reads one policy and hides it from another organization', async () => {
    const read = await request(server())
      .get(`/api/v1/sla/policies/${policyId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(read.body.name).toBe('Default');

    const other = await registerOwner('policies-other');
    const hidden = await request(server())
      .get(`/api/v1/sla/policies/${policyId}`)
      .set('Authorization', `Bearer ${other.accessToken}`)
      .expect(404);
    expect(hidden.body.error.code).toBe('SLA_POLICY_NOT_FOUND');

    const missing = await request(server())
      .get('/api/v1/sla/policies/8a1f0f0e-1111-4222-8333-444455556666')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(404);
    expect(missing.body.error.code).toBe('SLA_POLICY_NOT_FOUND');
  });

  it('renames a policy without touching the open ticket deadlines', async () => {
    const ticket = await request(server())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ subject: 'Rename keeps the deadline', description: 'Only the label changes.', customerId })
      .expect(201);
    const before = await trackingOf(ticket.body.id as string);

    const updated = await request(server())
      .patch(`/api/v1/sla/policies/${policyId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Default support policy' })
      .expect(200);
    expect(updated.body.name).toBe('Default support policy');
    expect(updated.body.firstResponseMinutes).toBe(60);

    const after = await trackingOf(ticket.body.id as string);
    expect(after?.firstResponseDueAt?.toISOString()).toBe(before?.firstResponseDueAt?.toISOString());
  });

  it('re-plans the open tickets when a target changes', async () => {
    const ticket = await request(server())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ subject: 'New target moves the deadline', description: 'The response window doubles.', customerId })
      .expect(201);
    const before = await trackingOf(ticket.body.id as string);

    const updated = await request(server())
      .patch(`/api/v1/sla/policies/${policyId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ firstResponseMinutes: 120 })
      .expect(200);
    expect(updated.body.firstResponseMinutes).toBe(120);

    const after = await trackingOf(ticket.body.id as string);
    const gapMinutes = Math.round(
      ((after?.firstResponseDueAt as Date).getTime() - (before?.firstResponseDueAt as Date).getTime()) / 60_000
    );
    expect(gapMinutes).toBe(60);
  });

  it('keeps the breach history but drops a breach whose ticket was deleted', async () => {
    const kept = await request(server())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ subject: 'Breach that stays', description: 'The ticket is still there.', customerId })
      .expect(201);
    const gone = await request(server())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ subject: 'Breach whose ticket goes', description: 'Deleted after the breach.', customerId })
      .expect(201);

    // A breach is written the way the sweep writes it, then one of the two tickets is soft-deleted.
    await runWithTenant(tenantOf(owner.organization.id), async () => {
      for (const ticketId of [kept.body.id as string, gone.body.id as string]) {
        const tracking = await prisma.scoped.slaTracking.findFirst({ where: { ticketId } });
        await prisma.scoped.slaBreach.create({
          data: {
            organizationId: owner.organization.id,
            ticketId,
            slaTrackingId: tracking?.id as string,
            breachType: 'first_response',
            dueAt: new Date(Date.now() - 60 * 60_000),
            breachedAt: new Date(Date.now() - 30 * 60_000),
            minutesOver: 30,
            detectedBy: 'sweep'
          }
        });
      }
      await prisma.scoped.ticket.update({ where: { id: gone.body.id as string }, data: { deletedAt: new Date() } });
    });

    const response = await request(server())
      .get('/api/v1/sla/breaches')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const rows = response.body as Array<{ ticketId: string | null; subject: string }>;
    expect(rows.some((row) => row.ticketId === kept.body.id)).toBe(true);
    expect(rows.some((row) => row.subject === 'Breach whose ticket goes')).toBe(false);
  });

  it('refuses an empty change and a target outside the allowed range', async () => {
    await request(server())
      .patch(`/api/v1/sla/policies/${policyId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({})
      .expect(400);
    await request(server())
      .patch(`/api/v1/sla/policies/${policyId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ firstResponseMinutes: 0 })
      .expect(400);
  });
});
