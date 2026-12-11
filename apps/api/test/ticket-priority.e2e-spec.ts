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

interface TicketDetail {
  id: string;
  priority: string;
  status: string;
  version: number;
  createdAt: string;
  sla: { policyName: string; firstResponseDueAt: string; resolutionDueAt: string; state: string } | null;
}

/**
 * docs/06 BRL-03 and SLA-T06/T07: the priority selects the policy, so changing it re-plans both
 * deadlines from the moment the ticket was opened, not from the moment it changed. A breach
 * recorded before the change is history and stays; the deadlines move to the new policy.
 *
 * The tests drive the real endpoints. The only thing arranged directly is the second policy,
 * because the SLA screen can edit a policy's targets but the API has no route that creates one.
 */
describe('ticket priority change (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const sent: MailMessage[] = [];
  let owner: Session;
  let customerId: string;

  const server = () => app.getHttpServer();
  const auth = () => ({ Authorization: `Bearer ${owner.accessToken}` });

  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };

  const tenantOf = (): TenantContext => ({
    organizationId: owner.organization.id,
    userId: '',
    membershipId: '',
    sessionId: '',
    roleKey: 'owner',
    permissions: new Set<string>()
  });

  async function createTicket(subject: string): Promise<TicketDetail> {
    const created = await request(server())
      .post('/api/v1/tickets')
      .set(auth())
      .send({ subject, description: 'The invoice total does not match the order.', customerId })
      .expect(201);
    return created.body as TicketDetail;
  }

  const detailOf = async (id: string): Promise<TicketDetail> => {
    const response = await request(server()).get(`/api/v1/tickets/${id}`).set(auth()).expect(200);
    return response.body as TicketDetail;
  };

  const activityOf = async (id: string) =>
    (await request(server()).get(`/api/v1/tickets/${id}/activity`).set(auth()).expect(200)).body as Array<{
      action: string;
      field: string | null;
      fromValue: string | null;
      toValue: string | null;
    }>;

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

    const email = `priority-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `Priority ${stamp}`, fullName: 'Owner', email, password: ownerPassword })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    owner = (await request(server()).post('/api/v1/auth/login').send({ email, password: ownerPassword }).expect(200)).body as Session;

    // An urgent policy with targets a third of the default's, so the re-plan is visible in the dates.
    await runWithTenant(tenantOf(), async () =>
      prisma.scoped.slaPolicy.create({
        data: {
          organizationId: owner.organization.id,
          name: 'Urgent',
          priority: 'urgent',
          firstResponseMinutes: 60,
          resolutionMinutes: 120,
          pauseOnPending: false,
          isActive: true,
          isDefault: false
        }
      })
    );

    const customer = await request(server())
      .post('/api/v1/customers')
      .set(auth())
      .send({ fullName: 'Priority Customer', email: `priority-customer-${stamp}@example.test` })
      .expect(201);
    customerId = customer.body.id as string;
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('re-plans both deadlines from the creation time when the priority changes', async () => {
    const ticket = await createTicket('Priority change re-plans the SLA');
    expect(ticket.sla?.policyName).toBe('Default');

    const before = await detailOf(ticket.id);
    const created = new Date(before.createdAt).getTime();
    const oldFirstResponse = new Date(before.sla?.firstResponseDueAt as string).getTime();

    const changed = await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/priority`)
      .set(auth())
      .send({ priority: 'urgent', version: before.version })
      .expect(200);

    const after = changed.body as TicketDetail;
    expect(after.priority).toBe('urgent');
    expect(after.sla?.policyName).toBe('Urgent');

    // The organization's policy has no business hours configured, so the calendar counts every
    // minute and the new deadline is the creation minute plus the urgent target. The calendar
    // works in whole local minutes, which is why the seconds of the creation time are dropped.
    const minuteFloor = (ms: number): number => ms - (ms % MINUTE);
    expect(new Date(after.sla?.firstResponseDueAt as string).getTime()).toBe(minuteFloor(created) + 60 * MINUTE);
    expect(new Date(after.sla?.resolutionDueAt as string).getTime()).toBe(minuteFloor(created) + 120 * MINUTE);
    expect(new Date(after.sla?.firstResponseDueAt as string).getTime()).toBeLessThan(oldFirstResponse);
  });

  it('records the change in the ticket activity feed', async () => {
    const ticket = await createTicket('Priority change is recorded');
    const before = await detailOf(ticket.id);

    await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/priority`)
      .set(auth())
      .send({ priority: 'high', version: before.version })
      .expect(200);

    const activity = await activityOf(ticket.id);
    const row = activity.find((entry) => entry.action === 'priority_changed');
    expect(row).toBeDefined();
    expect(row?.field).toBe('priority');
    expect(row?.fromValue).toBe('normal');
    expect(row?.toValue).toBe('high');
  });

  it('refuses a stale version instead of overwriting a newer change', async () => {
    const ticket = await createTicket('Priority change is guarded by the version');
    const before = await detailOf(ticket.id);

    await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/priority`)
      .set(auth())
      .send({ priority: 'high', version: before.version })
      .expect(200);

    const stale = await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/priority`)
      .set(auth())
      .send({ priority: 'low', version: before.version })
      .expect(409);
    expect((stale.body as { error: { code: string } }).error.code).toBe('TICKET_CONFLICT');
  });

  it('does nothing when the priority is already the one asked for', async () => {
    const ticket = await createTicket('Same priority is a no-op');
    const before = await detailOf(ticket.id);

    const response = await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/priority`)
      .set(auth())
      .send({ priority: 'normal', version: before.version })
      .expect(200);

    expect((response.body as TicketDetail).version).toBe(before.version);
    const rows = await activityOf(ticket.id);
    expect(rows.filter((entry) => entry.action === 'priority_changed')).toHaveLength(0);
  });

  it('keeps a breach recorded before the change and moves the deadlines forward', async () => {
    const ticket = await createTicket('A recorded breach survives the change');
    const before = await detailOf(ticket.id);

    // Push both deadlines into the past, then let the real sweep record the first-response breach.
    const past = new Date(Date.now() - 90 * MINUTE);
    await runWithTenant(tenantOf(), async () =>
      prisma.scoped.slaTracking.update({
        where: { ticketId: ticket.id },
        data: { firstResponseDueAt: past, resolutionDueAt: past, nextCheckAt: past, state: 'ok' }
      })
    );
    const swept = await request(server()).post('/api/v1/sla/sweep').set(auth()).expect(200);
    expect((swept.body as { breached: number }).breached).toBeGreaterThan(0);

    const breachesBefore = await request(server()).get('/api/v1/sla/breaches').set(auth()).expect(200);
    const ticketNumber = (before as unknown as { ticketNumber: string }).ticketNumber;
    expect(
      (breachesBefore.body as Array<{ ticketNumber: string }>).filter((row) => row.ticketNumber === ticketNumber).length
    ).toBeGreaterThan(0);

    await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/priority`)
      .set(auth())
      .send({ priority: 'urgent', version: before.version })
      .expect(200);

    const breachesAfter = await request(server()).get('/api/v1/sla/breaches').set(auth()).expect(200);
    expect(
      (breachesAfter.body as Array<{ ticketNumber: string }>).filter((row) => row.ticketNumber === ticketNumber).length
    ).toBe(
      (breachesBefore.body as Array<{ ticketNumber: string }>).filter((row) => row.ticketNumber === ticketNumber).length
    );

    const after = await detailOf(ticket.id);
    expect(new Date(after.sla?.resolutionDueAt as string).getTime()).toBeGreaterThan(Date.now());
    expect(after.sla?.state).not.toBe('breached');
  });

  it('needs a session', async () => {
    const ticket = await createTicket('Priority change needs a session');
    await request(server())
      .patch(`/api/v1/tickets/${ticket.id}/priority`)
      .send({ priority: 'low', version: 0 })
      .expect(401);
  });
});
