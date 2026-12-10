import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';
import { PrismaService } from '../src/database/prisma.service';
import { TokenService } from '../src/modules/auth/token.service';
import { runWithTenant, type TenantContext } from '../src/database/tenant-context';

const ownerPassword = 'Str0ngPassword!x';
const firstPassword = 'PortalPass!2026';
const secondPassword = 'PortalPass!2027';
const stamp = Date.now();
const customerEmail = `reset-person-${stamp}@example.test`;
const ownerEmail = `reset-owner-${stamp}@example.test`;

describe('portal password reset (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokens: TokenService;
  const sent: MailMessage[] = [];
  let accessToken: string;
  let customerId: string;

  const server = () => app.getHttpServer();
  const mailsTo = (email: string): MailMessage[] => sent.filter((message) => message.to === email);
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const resetToken = (): string => tokenFrom(customerEmail, '/portal/reset');
  const tenantOf = (organizationId: string): TenantContext => ({
    organizationId,
    userId: '',
    membershipId: '',
    sessionId: '',
    roleKey: 'owner',
    permissions: new Set<string>()
  });
  let organizationId: string;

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
    tokens = app.get(TokenService);

    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `Portal Reset ${stamp}`, fullName: 'Owner', email: ownerEmail, password: ownerPassword })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(ownerEmail, '/verify-email') }).expect(200);
    const login = await request(server()).post('/api/v1/auth/login').send({ email: ownerEmail, password: ownerPassword }).expect(200);
    accessToken = login.body.accessToken as string;
    organizationId = login.body.organization.id as string;

    const customer = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ fullName: 'Reset Person', email: customerEmail })
      .expect(201);
    customerId = customer.body.id as string;

    await request(server())
      .post(`/api/v1/customers/${customerId}/portal/invite`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    await request(server()).post('/api/v1/portal/accept').send({ token: inviteToken(), password: firstPassword }).expect(200);
  }, 60_000);

  function inviteToken(): string {
    const mail = [...sent].reverse().find((message) => message.to === customerEmail);
    const match = /\/portal\/accept\?token=([A-Za-z0-9_-]+)/.exec(mail?.text ?? '');
    if (!match) throw new Error('no invite token');
    return match[1] as string;
  }

  afterAll(async () => {
    await app.close();
  });

  it('answers the same way for an unknown address and a team address, and mails neither', async () => {
    const before = sent.length;
    const unknown = await request(server())
      .post('/api/v1/portal/password-reset')
      .send({ email: `nobody-${stamp}@example.test` })
      .expect(200);
    expect(unknown.body).toEqual({ requested: true });

    const team = await request(server()).post('/api/v1/portal/password-reset').send({ email: ownerEmail }).expect(200);
    expect(team.body).toEqual({ requested: true });

    expect(sent.length).toBe(before);
    const stored = await runWithTenant(tenantOf(organizationId), async () =>
      prisma.scoped.customerAccountToken.count({ where: { purpose: 'password_reset' } })
    );
    expect(stored).toBe(0);
  });

  it('mails a single-use link to a portal account and stores only its hash', async () => {
    await request(server()).post('/api/v1/portal/password-reset').send({ email: customerEmail }).expect(200);

    const mail = [...mailsTo(customerEmail)].reverse().find((message) => (message.text ?? '').includes('/portal/reset?token='));
    expect(mail).toBeDefined();
    expect((mail as unknown as { template?: string }).template).toBe('portal_password_reset');

    const plain = resetToken();
    const stored = await runWithTenant(tenantOf(organizationId), async () =>
      prisma.scoped.customerAccountToken.findMany({ where: { customerId, purpose: 'password_reset' } })
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]?.tokenHash).toBe(tokens.hash(plain));
    expect(stored[0]?.tokenHash).not.toBe(plain);
  });

  it('changes the password, kills the old one and the sessions that came before it', async () => {
    // A portal session that exists before the reset must not survive it.
    const session = await request(server()).post('/api/v1/portal/login').send({ email: customerEmail, password: firstPassword }).expect(200);
    const bearer = `Bearer ${session.body.accessToken as string}`;
    await request(server()).get('/api/v1/portal/me').set('Authorization', bearer).expect(200);

    const token = resetToken();
    const confirmed = await request(server())
      .post('/api/v1/portal/password-reset/confirm')
      .send({ token, password: secondPassword })
      .expect(200);
    expect(confirmed.body.email).toBe(customerEmail);

    await request(server()).post('/api/v1/portal/login').send({ email: customerEmail, password: firstPassword }).expect(401);
    await request(server()).post('/api/v1/portal/login').send({ email: customerEmail, password: secondPassword }).expect(200);
    await request(server()).get('/api/v1/portal/me').set('Authorization', bearer).expect(401);
  });

  it('refuses the same link twice and any link that is not a reset link', async () => {
    const token = resetToken();
    const second = await request(server())
      .post('/api/v1/portal/password-reset/confirm')
      .send({ token, password: firstPassword })
      .expect(400);
    expect(JSON.stringify(second.body)).toContain('PORTAL_RESET_USED');

    const unknown = await request(server())
      .post('/api/v1/portal/password-reset/confirm')
      .send({ token: 'b'.repeat(40), password: firstPassword })
      .expect(400);
    expect(JSON.stringify(unknown.body)).toContain('PORTAL_RESET_INVALID');
  });

  it('retires the older link when a new one is asked for, and refuses an expired one', async () => {
    await request(server()).post('/api/v1/portal/password-reset').send({ email: customerEmail }).expect(200);
    const older = resetToken();
    await request(server()).post('/api/v1/portal/password-reset').send({ email: customerEmail }).expect(200);
    const newer = resetToken();
    expect(newer).not.toBe(older);

    const retired = await request(server())
      .post('/api/v1/portal/password-reset/confirm')
      .send({ token: older, password: firstPassword })
      .expect(400);
    expect(JSON.stringify(retired.body)).toContain('PORTAL_RESET_USED');

    await runWithTenant(tenantOf(organizationId), async () =>
      prisma.scoped.customerAccountToken.updateMany({
        where: { customerId, purpose: 'password_reset', usedAt: null },
        data: { expiresAt: new Date(Date.now() - 60_000) }
      })
    );
    const expired = await request(server())
      .post('/api/v1/portal/password-reset/confirm')
      .send({ token: newer, password: firstPassword })
      .expect(400);
    expect(JSON.stringify(expired.body)).toContain('PORTAL_RESET_EXPIRED');

    // The password still works: a refused link never touches it.
    await request(server()).post('/api/v1/portal/login').send({ email: customerEmail, password: secondPassword }).expect(200);
  });
});
