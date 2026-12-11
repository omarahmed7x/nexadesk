import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const password = 'Str0ngPassword!x';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
  membership: { roleKey: string };
}

interface OrganizationRow {
  id: string;
  name: string;
  slug: string;
  status: string;
  counts: { members: number; customers: number; tickets: number };
  plan: string | null;
}

/**
 * docs/04-security.md T-21 and ISO-16, docs/05 §2.13: platform administration is a separate
 * scope, it reaches across tenants on purpose, and every write it makes lands in the affected
 * organization's own audit trail.
 */
describe('platform administration (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const sent: MailMessage[] = [];
  let ownerA: Session;
  let ownerB: Session;
  let platformToken = '';

  const server = () => app.getHttpServer();
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });
  const platform = () => ({ Authorization: `Bearer ${platformToken}` });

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

    ownerA = await register(`Platform A ${stamp}`, `platform-a-${stamp}@example.test`);
    ownerB = await register(`Platform B ${stamp}`, `platform-b-${stamp}@example.test`);

    // The flag is what makes an account a platform administrator; nothing else grants it.
    await prisma.unscoped.user.update({
      where: { email: `platform-a-${stamp}@example.test` },
      data: { isPlatformAdmin: true }
    });
  }, 90_000);

  afterAll(async () => {
    await app.close();
  });

  it('refuses the platform sign-in to an account without the flag', async () => {
    await request(server())
      .post('/api/v1/platform/auth/login')
      .send({ email: `platform-b-${stamp}@example.test`, password })
      .expect(401);
  });

  it('signs a platform administrator in on a separate scope', async () => {
    const response = await request(server())
      .post('/api/v1/platform/auth/login')
      .send({ email: `platform-a-${stamp}@example.test`, password })
      .expect(200);
    platformToken = response.body.accessToken as string;
    expect(platformToken).toBeTruthy();
    expect(response.body.permissions).toEqual(
      expect.arrayContaining(['platform.organizations.view', 'platform.organizations.manage', 'platform.metrics.view'])
    );
  });

  it('keeps the two scopes apart in both directions', async () => {
    const teamTokenOnPlatform = await request(server())
      .get('/api/v1/platform/organizations')
      .set(auth(ownerA))
      .expect(403);
    expect(teamTokenOnPlatform.body.error.code).toBe('NOT_A_PLATFORM_SESSION');

    const platformTokenOnTeam = await request(server())
      .get('/api/v1/customers')
      .set(platform())
      .expect(403);
    expect(platformTokenOnTeam.body.error.code).toBe('PLATFORM_SESSION_ON_TEAM_ROUTE');
  });

  it('lists every organization across tenants, and filters by name', async () => {
    const all = await request(server()).get('/api/v1/platform/organizations?limit=100').set(platform()).expect(200);
    const items = all.body.items as OrganizationRow[];
    expect(all.body.total).toBeGreaterThanOrEqual(2);
    expect(items.some((row) => row.id === ownerA.organization.id)).toBe(true);
    expect(items.some((row) => row.id === ownerB.organization.id)).toBe(true);
    expect(items.every((row) => typeof row.counts.members === 'number')).toBe(true);

    const filtered = await request(server())
      .get(`/api/v1/platform/organizations?search=${encodeURIComponent(`Platform B ${stamp}`)}`)
      .set(platform())
      .expect(200);
    const found = filtered.body.items as OrganizationRow[];
    expect(found).toHaveLength(1);
    expect(found[0]?.id).toBe(ownerB.organization.id);
  });

  it('returns one organization with its live usage', async () => {
    const detail = await request(server())
      .get(`/api/v1/platform/organizations/${ownerB.organization.id}`)
      .set(platform())
      .expect(200);
    expect(detail.body.id).toBe(ownerB.organization.id);
    expect(detail.body.counts).toMatchObject({ members: expect.any(Number), tickets: expect.any(Number) });
    expect(detail.body.ownerEmail).toBe(`platform-b-${stamp}@example.test`);
  });

  it('suspends an organization, ends its sessions, and records it in that organization trail', async () => {
    const suspended = await request(server())
      .post(`/api/v1/platform/organizations/${ownerB.organization.id}/suspend`)
      .set(platform())
      .send({ reason: 'Unpaid invoice after two reminders' })
      .expect(200);
    expect(suspended.body.status).toBe('suspended');

    // The organization's own sessions are dead the moment it is suspended.
    await request(server()).get('/api/v1/customers').set(auth(ownerB)).expect(401);

    const blocked = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: `platform-b-${stamp}@example.test`, password });
    expect([401, 403]).toContain(blocked.status);

    const reactivated = await request(server())
      .post(`/api/v1/platform/organizations/${ownerB.organization.id}/reactivate`)
      .set(platform())
      .expect(200);
    expect(reactivated.body.status).toBe('active');

    // Back in business, and the organization can read what was done to it.
    ownerB = (await request(server())
      .post('/api/v1/auth/login')
      .send({ email: `platform-b-${stamp}@example.test`, password })
      .expect(200)).body as Session;
    await request(server()).get('/api/v1/customers').set(auth(ownerB)).expect(200);

    const trail = await request(server())
      .get('/api/v1/audit-logs?action=organization.suspended')
      .set(auth(ownerB))
      .expect(200);
    const rows = trail.body.items as Array<{ action: string; after: Record<string, unknown>; actorType: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.after).toMatchObject({ status: 'suspended', reason: 'Unpaid invoice after two reminders' });
    expect(rows[0]?.actorType).toBe('user');
  });

  it('refuses a suspension with no reason, and refuses an unknown organization', async () => {
    await request(server())
      .post(`/api/v1/platform/organizations/${ownerB.organization.id}/suspend`)
      .set(platform())
      .send({ reason: 'no' })
      .expect(400);
    await request(server())
      .get('/api/v1/platform/organizations/00000000-0000-4000-8000-000000000000')
      .set(platform())
      .expect(404);
  });

  it('creates and edits a plan, and keeps both changes in the platform trail', async () => {
    const created = await request(server())
      .post('/api/v1/platform/plans')
      .set(platform())
      .send({
        key: `sandbox-${stamp}`,
        name: 'Sandbox plan',
        description: 'Used by the platform suite only',
        monthlyPrice: 11,
        annualPrice: 111,
        maxUsers: 3,
        maxCustomers: 30,
        maxTicketsPerMonth: 300,
        storageLimitMb: 512,
        isActive: false,
        sortOrder: 90,
        features: [{ key: 'reports.export', enabled: true, limit: null }]
      })
      .expect(201);
    expect(created.body.key).toBe(`sandbox-${stamp}`);
    expect(created.body.subscriptionCount).toBe(0);

    const patched = await request(server())
      .patch(`/api/v1/platform/plans/${created.body.id}`)
      .set(platform())
      .send({ maxUsers: 9, features: [{ key: 'reports.export', enabled: false, limit: null }] })
      .expect(200);
    expect(patched.body.maxUsers).toBe(9);
    expect(patched.body.features).toEqual([{ key: 'reports.export', enabled: false, limit: null }]);

    const trail = await request(server())
      .get('/api/v1/platform/audit-logs?entityType=plan')
      .set(platform())
      .expect(200);
    const actions = (trail.body.items as Array<{ action: string; actorName: string | null }>).map((row) => row.action);
    // Newest first; earlier runs leave their own plan rows behind, so only the first two are ours.
    expect(actions.slice(0, 2)).toEqual(['plan.updated', 'plan.created']);
    expect(trail.body.items[0].actorName).toBe('Owner');

    const again = await request(server())
      .post('/api/v1/platform/plans')
      .set(platform())
      .send({ key: `sandbox-${stamp}`, name: 'Duplicate' })
      .expect(409);
    expect(again.body.error.code).toBe('PLAN_KEY_TAKEN');
  });

  it('shows the platform trail and refuses it to a tenant session', async () => {
    const trail = await request(server()).get('/api/v1/platform/audit-logs').set(platform()).expect(200);
    const actions = (trail.body.items as Array<{ action: string }>).map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(['organization.suspended', 'organization.reactivated']));
    expect(trail.body.total).toBeGreaterThanOrEqual(4);

    const actionsList = await request(server()).get('/api/v1/platform/audit-logs/actions').set(platform()).expect(200);
    expect(actionsList.body).toEqual(expect.arrayContaining(['organization.suspended', 'plan.created']));

    await request(server()).get('/api/v1/platform/audit-logs').set(auth(ownerB)).expect(403);
  });

  it('reads and changes platform settings, and records the change', async () => {
    const current = await request(server()).get('/api/v1/platform/settings').set(platform()).expect(200);
    expect(current.body).toMatchObject({
      defaultLocale: expect.stringMatching(/^(ar|en)$/),
      defaultTheme: expect.stringMatching(/^(light|dark|system)$/),
      maintenanceMode: expect.any(Boolean)
    });

    const changed = await request(server())
      .patch('/api/v1/platform/settings')
      .set(platform())
      .send({ maintenanceMode: true, maintenanceNote: 'Upgrading the database, back in 30 minutes' })
      .expect(200);
    expect(changed.body.maintenanceMode).toBe(true);
    expect(changed.body.maintenanceNote).toBe('Upgrading the database, back in 30 minutes');

    const reread = await request(server()).get('/api/v1/platform/settings').set(platform()).expect(200);
    expect(reread.body.maintenanceMode).toBe(true);

    const trail = await request(server())
      .get('/api/v1/platform/audit-logs?action=settings.updated')
      .set(platform())
      .expect(200);
    expect(trail.body.items[0]?.after).toMatchObject({ maintenanceMode: true });

    // Back to normal, so the setting does not leak into anything else.
    await request(server())
      .patch('/api/v1/platform/settings')
      .set(platform())
      .send({ maintenanceMode: false, maintenanceNote: null })
      .expect(200);

    await request(server())
      .patch('/api/v1/platform/settings')
      .set(platform())
      .send({ defaultLocale: 'fr' })
      .expect(400);
    await request(server()).get('/api/v1/platform/settings').set(auth(ownerB)).expect(403);
  });

  it('keeps the security and mail settings, merging rather than replacing them', async () => {
    const before = await request(server()).get('/api/v1/platform/settings').set(platform()).expect(200);
    expect(before.body.securityPolicy).toMatchObject({ passwordMinLength: expect.any(Number) });
    expect(before.body.mailSettings).toMatchObject({ fromEmail: expect.any(String) });

    const changed = await request(server())
      .patch('/api/v1/platform/settings')
      .set(platform())
      .send({ securityPolicy: { passwordMinLength: 14 }, mailSettings: { fromName: 'NexaDesk Support' } })
      .expect(200);
    expect(changed.body.securityPolicy.passwordMinLength).toBe(14);
    // The fields the request did not mention are still there.
    expect(changed.body.securityPolicy.maxFailedLogins).toBe(before.body.securityPolicy.maxFailedLogins);
    expect(changed.body.mailSettings.fromName).toBe('NexaDesk Support');
    expect(changed.body.mailSettings.fromEmail).toBe(before.body.mailSettings.fromEmail);
    // The row records who changed it last.
    expect(changed.body.updatedBy).toEqual(expect.any(String));

    await request(server())
      .patch('/api/v1/platform/settings')
      .set(platform())
      .send({ securityPolicy: { passwordMinLength: 4 } })
      .expect(400);
    await request(server())
      .patch('/api/v1/platform/settings')
      .set(platform())
      .send({ mailSettings: { fromEmail: 'not-an-email' } })
      .expect(400);

    // Put the floor back where it was.
    await request(server())
      .patch('/api/v1/platform/settings')
      .set(platform())
      .send({
        securityPolicy: { passwordMinLength: before.body.securityPolicy.passwordMinLength },
        mailSettings: { fromName: before.body.mailSettings.fromName }
      })
      .expect(200);
  });

  it('locks the platform sign-in after five wrong passwords', async () => {
    const email = `platform-c-${stamp}@example.test`;
    await register(`Platform C ${stamp}`, email);
    await prisma.unscoped.user.update({ where: { email }, data: { isPlatformAdmin: true } });

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await request(server()).post('/api/v1/platform/auth/login').send({ email, password: 'WrongPassword!1' }).expect(401);
    }
    const locked = await request(server())
      .post('/api/v1/platform/auth/login')
      .send({ email, password })
      .expect(401);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('does not lock a normal account that tries the platform sign-in', async () => {
    const email = `platform-d-${stamp}@example.test`;
    await register(`Platform D ${stamp}`, email);

    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const response = await request(server()).post('/api/v1/platform/auth/login').send({ email, password }).expect(401);
      expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
    }
    // The tenant sign-in still works: the right password was never a guess.
    await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200);
  });

  it('reports platform metrics across every tenant', async () => {
    const metrics = await request(server()).get('/api/v1/platform/metrics').set(platform()).expect(200);
    expect(metrics.body.organizations.total).toBeGreaterThanOrEqual(2);
    expect(metrics.body.organizations.active).toBeGreaterThanOrEqual(2);
    expect(metrics.body.users).toBeGreaterThanOrEqual(2);
    expect(metrics.body.tickets).toMatchObject({ total: expect.any(Number), open: expect.any(Number) });
    expect(Array.isArray(metrics.body.subscriptions)).toBe(true);
  });

  it('needs a session', async () => {
    await request(server()).get('/api/v1/platform/organizations').expect(401);
  });
});
