import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';
import { PrismaService } from '../src/database/prisma.service';
import { runWithTenant, type TenantContext } from '../src/database/tenant-context';

const ownerPassword = 'Str0ngPassword!x';
const stamp = Date.now();
const MINUTE = 60_000;

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
}

interface SweepResult {
  checked: number;
  breached: number;
  atRisk: number;
  met: number;
}

/**
 * The sweep is the only thing that moves a deadline to a state, so these tests drive it the
 * way the scheduled job does: real tickets, real policies, deadlines pushed into the past,
 * then the same POST the operator has. A second run must change nothing.
 */
describe('SLA sweep (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const sent: MailMessage[] = [];
  let ownerA: Session;
  let ownerB: Session;
  let customerId: string;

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

  /** The context the API builds for a request; the tests use it to arrange deadlines. */
  const tenantOf = (session: Session): TenantContext => ({
    organizationId: session.organization.id,
    userId: '',
    membershipId: '',
    sessionId: '',
    roleKey: 'owner',
    permissions: new Set<string>()
  });

  async function createTicket(session: Session, subject: string, customer: string): Promise<{ id: string; version: number }> {
    const response = await request(server())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .send({ subject, description: 'The customer cannot finish the checkout.', customerId: customer })
      .expect(201);
    return response.body as { id: string; version: number };
  }

  async function sweep(session: Session): Promise<SweepResult> {
    const response = await request(server())
      .post('/api/v1/sla/sweep')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .expect(200);
    return response.body as SweepResult;
  }

  /** Moves the stored deadlines so the next sweep has something to decide. */
  async function moveDeadlines(
    session: Session,
    ticketId: string,
    deadlines: { firstResponseDueAt: Date; resolutionDueAt: Date }
  ): Promise<void> {
    await runWithTenant(tenantOf(session), async () =>
      prisma.scoped.slaTracking.update({
        where: { ticketId },
        data: { ...deadlines, nextCheckAt: deadlines.firstResponseDueAt }
      })
    );
  }

  const trackingOf = (session: Session, ticketId: string) =>
    runWithTenant(tenantOf(session), async () =>
      prisma.scoped.slaTracking.findFirst({ where: { ticketId } })
    );

  const breachesOf = (session: Session, ticketId: string) =>
    runWithTenant(tenantOf(session), async () =>
      prisma.scoped.slaBreach.findMany({ where: { ticketId }, orderBy: { breachedAt: 'asc' } })
    );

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

    ownerA = await register(`Sla A ${stamp}`, `sla-a-${stamp}@example.test`);
    ownerB = await register(`Sla B ${stamp}`, `sla-b-${stamp}@example.test`);

    // Policies have no API yet (docs/07-api.md §5), so the organization's default is written
    // the way the seed writes it: four hours to the first reply, one day to resolution.
    await runWithTenant(tenantOf(ownerA), async () =>
      prisma.scoped.slaPolicy.create({
        data: {
          organizationId: ownerA.organization.id,
          name: 'Default',
          priority: 'normal',
          firstResponseMinutes: 240,
          resolutionMinutes: 1440,
          isDefault: true
        }
      })
    );

    const customer = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ fullName: 'Sla Customer', email: `sla-customer-${stamp}@example.test` })
      .expect(201);
    customerId = customer.body.id;
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('stamps both deadlines from the organization default when a ticket opens', async () => {
    const ticket = await createTicket(ownerA, 'Printer will not print', customerId);
    const tracking = await trackingOf(ownerA, ticket.id);

    expect(tracking).not.toBeNull();
    expect(tracking?.state).toBe('ok');
    expect(tracking?.firstResponseAt).toBeNull();
    const minutesToFirstResponse = Math.round(
      ((tracking as { firstResponseDueAt: Date }).firstResponseDueAt.getTime() - Date.now()) / MINUTE
    );
    expect(minutesToFirstResponse).toBeGreaterThan(230);
    expect(minutesToFirstResponse).toBeLessThanOrEqual(240);
    expect(tracking?.nextCheckAt?.getTime()).toBe(tracking?.firstResponseDueAt.getTime());
  });

  it('records a first-response breach once and a second sweep writes nothing', async () => {
    const ticket = await createTicket(ownerA, 'Invoice is wrong', customerId);
    await moveDeadlines(ownerA, ticket.id, {
      firstResponseDueAt: new Date(Date.now() - 90 * MINUTE),
      resolutionDueAt: new Date(Date.now() + 1200 * MINUTE)
    });

    const first = await sweep(ownerA);
    expect(first.breached).toBeGreaterThanOrEqual(1);

    const breaches = await breachesOf(ownerA, ticket.id);
    expect(breaches).toHaveLength(1);
    expect(breaches[0]?.breachType).toBe('first_response');
    expect(breaches[0]?.minutesOver).toBeGreaterThanOrEqual(90);
    expect(breaches[0]?.detectedBy).toBe('sweep');

    const afterFirst = await trackingOf(ownerA, ticket.id);
    expect(afterFirst?.state).toBe('breached');
    // The only deadline left is the resolution one.
    expect(afterFirst?.nextCheckAt?.getTime()).toBe(afterFirst?.resolutionDueAt.getTime());

    const second = await sweep(ownerA);
    expect(second.breached).toBe(0);
    expect(await breachesOf(ownerA, ticket.id)).toHaveLength(1);
    expect((await trackingOf(ownerA, ticket.id))?.updatedAt.getTime()).toBe(afterFirst?.updatedAt.getTime());
  });

  it('records a resolution breach when both deadlines have passed', async () => {
    const ticket = await createTicket(ownerA, 'Refund never arrived', customerId);
    await moveDeadlines(ownerA, ticket.id, {
      firstResponseDueAt: new Date(Date.now() - 200 * MINUTE),
      resolutionDueAt: new Date(Date.now() - 30 * MINUTE)
    });

    await sweep(ownerA);

    const breaches = await breachesOf(ownerA, ticket.id);
    expect(breaches).toHaveLength(1);
    expect(breaches[0]?.breachType).toBe('resolution');
    expect(breaches[0]?.minutesOver).toBeGreaterThanOrEqual(30);

    const tracking = await trackingOf(ownerA, ticket.id);
    expect(tracking?.state).toBe('breached');
    expect(tracking?.nextCheckAt).toBeNull();
  });

  it('marks a near deadline as at risk without recording a breach', async () => {
    const ticket = await createTicket(ownerA, 'Login loop on mobile', customerId);
    await moveDeadlines(ownerA, ticket.id, {
      firstResponseDueAt: new Date(Date.now() + 20 * MINUTE),
      resolutionDueAt: new Date(Date.now() + 1200 * MINUTE)
    });

    await sweep(ownerA);

    const tracking = await trackingOf(ownerA, ticket.id);
    expect(tracking?.state).toBe('at_risk');
    expect(await breachesOf(ownerA, ticket.id)).toHaveLength(0);
  });

  it('stops the clocks when the ticket is resolved, and a reply stops the first-response one', async () => {
    const ticket = await createTicket(ownerA, 'Duplicate charge', customerId);
    await moveDeadlines(ownerA, ticket.id, {
      firstResponseDueAt: new Date(Date.now() - 10 * MINUTE),
      resolutionDueAt: new Date(Date.now() + 600 * MINUTE)
    });

    await request(server())
      .post(`/api/v1/tickets/${ticket.id}/messages`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ body: 'We have refunded the duplicate charge.', isInternal: false })
      .expect(201);

    const afterReply = await trackingOf(ownerA, ticket.id);
    expect(afterReply?.firstResponseAt).not.toBeNull();
    expect(afterReply?.nextCheckAt?.getTime()).toBe(afterReply?.resolutionDueAt.getTime());

    // The reply came after the deadline, so the breach is recorded by the reply itself even
    // when no sweep ran while the ticket sat unanswered.
    const lateBreaches = await breachesOf(ownerA, ticket.id);
    expect(lateBreaches).toHaveLength(1);
    expect(lateBreaches[0]?.breachType).toBe('first_response');
    expect(lateBreaches[0]?.detectedBy).toBe('reply');
    expect(lateBreaches[0]?.minutesOver).toBeGreaterThanOrEqual(10);

    // With the first response in, only the resolution deadline is left, and it is far away.
    await sweep(ownerA);
    expect((await trackingOf(ownerA, ticket.id))?.state).toBe('ok');

    const detail = await request(server())
      .get(`/api/v1/tickets/${ticket.id}`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);

    await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/status`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ status: 'resolved', version: detail.body.version })
      .expect(200);

    const resolved = await trackingOf(ownerA, ticket.id);
    expect(resolved?.state).toBe('met');
    expect(resolved?.resolvedAt).not.toBeNull();
    expect(resolved?.nextCheckAt).toBeNull();

    const finalSweep = await sweep(ownerA);
    expect(finalSweep.checked).toBeGreaterThanOrEqual(0);
    expect((await trackingOf(ownerA, ticket.id))?.state).toBe('met');
    expect(await breachesOf(ownerA, ticket.id)).toHaveLength(1);
  });

  it('never reads another organization\'s deadlines', async () => {
    const result = await sweep(ownerB);
    expect(result.checked).toBe(0);
    expect(result.breached).toBe(0);
  });

  it('refuses the sweep without a session', async () => {
    await request(server()).post('/api/v1/sla/sweep').expect(401);
  });
});
