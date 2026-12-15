import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';
import { PrismaService } from '../src/database/prisma.service';

const password = 'Str0ngPassword!x';
const memberPassword = 'Str0ngPassword!y';
const stamp = Date.now();

interface Session {
  accessToken: string;
  user: { id: string };
  organization: { id: string };
}

/**
 * settings.security. The organization controls its own idle timeout and nothing else: the lockout
 * and the password rules are platform policy, shown read-only, because the account is global.
 */
describe('organization security settings (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const sent: MailMessage[] = [];
  let owner: Session;
  let other: Session;
  let manager: Session;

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
    prisma = app.get(PrismaService);

    owner = await register(`Security ${stamp}`, `security-owner-${stamp}@example.test`);
    other = await register(`Security other ${stamp}`, `security-other-${stamp}@example.test`);

    const roles = await request(server()).get('/api/v1/roles').set(auth(owner)).expect(200);
    const managerRole = (roles.body as Array<{ id: string; key: string }>).find((row) => row.key === 'manager');
    if (!managerRole) throw new Error('no manager role');
    const managerEmail = `security-manager-${stamp}@example.test`;
    await request(server()).post('/api/v1/invitations').set(auth(owner)).send({ email: managerEmail, roleId: managerRole.id }).expect(201);
    await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token: tokenFrom(managerEmail, '/accept-invitation'), fullName: 'Security Manager', password: memberPassword })
      .expect(201);
    manager = (await request(server()).post('/api/v1/auth/login').send({ email: managerEmail, password: memberPassword }).expect(200))
      .body as Session;
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  it('reads the settings with the platform rules shown alongside', async () => {
    const response = await request(server()).get('/api/v1/settings/security').set(auth(owner)).expect(200);
    expect(response.body.sessionIdleMinutes).toBeNull();
    expect(response.body.platformPolicy).toEqual({ lockoutMinutes: 15, maxFailedLogins: 5, passwordMinLength: 12 });
  });

  it('saves the idle timeout and reads it back', async () => {
    const saved = await request(server())
      .patch('/api/v1/settings/security')
      .set(auth(owner))
      .send({ sessionIdleMinutes: 45 })
      .expect(200);
    expect(saved.body.sessionIdleMinutes).toBe(45);
    const read = await request(server()).get('/api/v1/settings/security').set(auth(owner)).expect(200);
    expect(read.body.sessionIdleMinutes).toBe(45);
  });

  it('rejects a value outside the allowed range', async () => {
    await request(server()).patch('/api/v1/settings/security').set(auth(owner)).send({ sessionIdleMinutes: 2 }).expect(400);
    await request(server()).patch('/api/v1/settings/security').set(auth(owner)).send({ sessionIdleMinutes: 99999 }).expect(400);
    await request(server()).patch('/api/v1/settings/security').set(auth(owner)).send({}).expect(400);
  });

  it('refuses a role without settings.security', async () => {
    const read = await request(server()).get('/api/v1/settings/security').set(auth(manager)).expect(403);
    expect(read.body.error.code).toBe('PERMISSION_DENIED');
    await request(server()).patch('/api/v1/settings/security').set(auth(manager)).send({ sessionIdleMinutes: 30 }).expect(403);
  });

  it('keeps one organization’s policy out of another', async () => {
    const mine = await request(server()).get('/api/v1/settings/security').set(auth(other)).expect(200);
    expect(mine.body.sessionIdleMinutes).toBeNull();
    await request(server()).patch('/api/v1/settings/security').set(auth(other)).send({ sessionIdleMinutes: 90 }).expect(200);
    const stillMine = await request(server()).get('/api/v1/settings/security').set(auth(owner)).expect(200);
    expect(stillMine.body.sessionIdleMinutes).toBe(45);
  });

  it('signs a member out once the session has been idle past the timeout', async () => {
    await request(server()).patch('/api/v1/settings/security').set(auth(owner)).send({ sessionIdleMinutes: 5 }).expect(200);

    // Move the session's last use back in time instead of waiting five minutes. The update runs
    // through the tenant transaction because user_sessions is under row-level security: a query
    // without the organization context would see nothing, which is the isolation working.
    const aged = await prisma.withTenantTransaction(
      { organizationId: owner.organization.id, userId: owner.user.id },
      (tx) =>
        tx.userSession.updateMany({
          where: { userId: owner.user.id, revokedAt: null },
          data: { lastUsedAt: new Date(Date.now() - 30 * 60_000) }
        })
    );
    expect(aged.count).toBeGreaterThan(0);

    const response = await request(server()).get('/api/v1/tickets').set(auth(owner));
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('SESSION_IDLE_EXPIRED');

    // And the session really is closed: signing in again works, the old token does not.
    const again = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: `security-owner-${stamp}@example.test`, password })
      .expect(200);
    await request(server()).get('/api/v1/tickets').set(auth(again.body as Session)).expect(200);
  }, 30_000);
});
