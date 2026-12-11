import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';
import { SlaSchedulerService } from '../src/modules/sla/sla-scheduler.service';

const password = 'Str0ngPassword!x';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
}

/**
 * The scheduled sweep as a job: one pass at a time across instances, a time cap, and a record
 * of what the last pass did that the status endpoint reports.
 */
describe('SLA scheduler (e2e)', () => {
  let app: INestApplication;
  let scheduler: SlaSchedulerService;
  const sent: MailMessage[] = [];
  let owner: Session;

  const server = () => app.getHttpServer();
  const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ send: async (message: MailMessage) => { sent.push(message); } })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    scheduler = app.get(SlaSchedulerService);

    const email = `scheduler-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `scheduler ${stamp}`, fullName: 'Owner', email, password })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    owner = (await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200)).body as Session;
  }, 90_000);

  afterAll(async () => {
    await app.close();
  });

  it('reports the pass limits and an empty history before the first run', async () => {
    const response = await request(server()).get('/api/v1/sla/sweep/status').set(auth(owner)).expect(200);
    expect(response.body.intervalSeconds).toBe(60);
    expect(response.body.maxPassMs).toBe(20_000);
    expect(response.body.redisReachable).toBe(true);
  });

  it('runs one pass, and a second concurrent pass is refused by the lock', async () => {
    const [first, second] = await Promise.all([scheduler.tick(), scheduler.tick()]);
    const ran = [first, second].filter((result) => result.ran);
    const skipped = [first, second].filter((result) => !result.ran);
    expect(ran).toHaveLength(1);
    expect(skipped).toHaveLength(1);
    // Whichever instance lost the race says why: busy (same process) or locked (another one).
    expect(['busy', 'locked']).toContain(skipped[0]?.reason);
  });

  it('records the last pass with its real numbers', async () => {
    await scheduler.tick();
    const response = await request(server()).get('/api/v1/sla/sweep/status').set(auth(owner)).expect(200);
    const lastRun = response.body.lastRun as {
      startedAt: string;
      durationMs: number;
      organizations: number;
      truncated: boolean;
      failure: string | null;
    };
    expect(lastRun).not.toBeNull();
    expect(lastRun.failure).toBeNull();
    expect(lastRun.organizations).toBeGreaterThanOrEqual(1);
    expect(lastRun.durationMs).toBeGreaterThanOrEqual(0);
    expect(Date.parse(lastRun.startedAt)).toBeGreaterThan(0);
    // The pass ends the list of organizations, so the next one starts from the beginning.
    expect(response.body.cursor).toBeNull();
  });

  it('refuses the status route without a session', async () => {
    await request(server()).get('/api/v1/sla/sweep/status').expect(401);
  });
});
