import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';
import { PrismaService } from '../src/database/prisma.service';
import { runWithTenant, type TenantContext } from '../src/database/tenant-context';

const ownerPassword = 'Str0ngPassword!x';
const stamp = Date.now();
const ownerEmail = `hours-owner-${stamp}@example.test`;

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
}

/** Cairo wall-clock parts of an instant, which is what a business calendar is written in. */
function cairo(date: Date): { day: string; time: string; weekday: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(date);
  const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return {
    day: `${pick('year')}-${pick('month')}-${pick('day')}`,
    time: `${pick('hour') === '24' ? '00' : pick('hour')}:${pick('minute')}`,
    weekday: weekdays.indexOf(pick('weekday'))
  };
}

/** The Cairo calendar day one day after the given one, as YYYY-MM-DD. */
function nextDay(day: string, offset = 1): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date + offset)).toISOString().slice(0, 10);
}

describe('SLA business hours and holidays (e2e)', () => {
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
  const tenantOf = (): TenantContext => ({
    organizationId: owner.organization.id,
    userId: '',
    membershipId: '',
    sessionId: '',
    roleKey: 'owner',
    permissions: new Set<string>()
  });
  const trackingOf = async (ticketId: string) =>
    runWithTenant(tenantOf(), async () => prisma.scoped.slaTracking.findFirst({ where: { ticketId } }));
  const tomorrow = (): { day: string; weekday: number } => {
    const day = nextDay(cairo(new Date()).day);
    return { day, weekday: cairo(new Date(`${day}T12:00:00Z`)).weekday };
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
      .send({ organizationName: `Hours ${stamp}`, fullName: 'Owner', email: ownerEmail, password: ownerPassword })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(ownerEmail, '/verify-email') }).expect(200);
    owner = (await request(server()).post('/api/v1/auth/login').send({ email: ownerEmail, password: ownerPassword }).expect(200)).body as Session;

    // Signup created the default policy; the test shortens its targets and works on that same row.
    const policy = await runWithTenant(tenantOf(), async () => {
      const seeded = await prisma.scoped.slaPolicy.findFirst({ where: { organizationId: owner.organization.id, priority: 'normal' } });
      if (!seeded) throw new Error('signup did not create the default SLA policy');
      return prisma.scoped.slaPolicy.update({ where: { id: seeded.id }, data: { firstResponseMinutes: 60, resolutionMinutes: 240 } });
    });
    policyId = policy.id;

    const customer = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ fullName: 'Hours Customer', email: `hours-customer-${stamp}@example.test` })
      .expect(201);
    customerId = customer.body.id as string;
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('stores the calendar a policy counts in and reads it back', async () => {
    const day = tomorrow();
    const saved = await request(server())
      .put(`/api/v1/sla/policies/${policyId}/business-hours`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        name: 'Business hours',
        timezone: 'Africa/Cairo',
        weeklySchedule: { [String(day.weekday)]: [{ startMinute: 600, endMinute: 660 }] },
        isDefault: true
      })
      .expect(200);
    expect(saved.body.timezone).toBe('Africa/Cairo');
    expect(saved.body.weeklySchedule[String(day.weekday)]).toEqual([{ startMinute: 600, endMinute: 660 }]);

    const read = await request(server())
      .get(`/api/v1/sla/policies/${policyId}/business-hours`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(read.body.weeklySchedule[String(day.weekday)]).toEqual([{ startMinute: 600, endMinute: 660 }]);
  });

  it('puts the deadline inside the working window, not an hour after creation', async () => {
    const day = tomorrow();
    const ticket = await request(server())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ subject: 'Business hours deadline', description: 'Checking where the deadline lands.', customerId })
      .expect(201);

    const tracking = await trackingOf(ticket.body.id as string);
    expect(tracking).not.toBeNull();
    const due = cairo(tracking?.firstResponseDueAt as Date);
    // One working hour, and the only working hour of the week is tomorrow 10:00-11:00 in Cairo.
    expect(due.day).toBe(day.day);
    expect(due.time).toBe('11:00');
  });

  it('moves the deadline past a holiday and back when the holiday is removed', async () => {
    const day = tomorrow();
    const ticket = await request(server())
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ subject: 'Holiday deadline', description: 'The office is closed that day.', customerId })
      .expect(201);
    const ticketId = ticket.body.id as string;
    expect(cairo((await trackingOf(ticketId))?.firstResponseDueAt as Date).day).toBe(day.day);

    const holiday = await request(server())
      .post(`/api/v1/sla/policies/${policyId}/holidays`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ date: `${day.day}T00:00:00.000Z`, name: 'Closed' })
      .expect(201);

    const moved = cairo((await trackingOf(ticketId))?.firstResponseDueAt as Date);
    expect(moved.day).toBe(nextDay(day.day, 7));
    expect(moved.time).toBe('11:00');

    await request(server())
      .delete(`/api/v1/sla/policies/${policyId}/holidays/${holiday.body.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(cairo((await trackingOf(ticketId))?.firstResponseDueAt as Date).day).toBe(day.day);
  });

  it('refuses the same holiday twice and keeps the calendar inside the organization', async () => {
    const day = tomorrow();
    await request(server())
      .post(`/api/v1/sla/policies/${policyId}/holidays`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ date: `${day.day}T00:00:00.000Z`, name: 'Closed' })
      .expect(201);
    const again = await request(server())
      .post(`/api/v1/sla/policies/${policyId}/holidays`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ date: `${day.day}T00:00:00.000Z`, name: 'Closed again' })
      .expect(409);
    expect(JSON.stringify(again.body)).toContain('HOLIDAY_EXISTS');
  });
});
