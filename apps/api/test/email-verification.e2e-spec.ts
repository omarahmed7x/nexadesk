import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { TokenService } from '../src/modules/auth/token.service';

const password = 'Str0ngPassword!x';
const stamp = Date.now();

/**
 * Email verification is a gate in front of every session, so these tests are about what
 * the server refuses, not only about what it allows.
 */
describe('email verification (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokens: TokenService;

  const server = () => app.getHttpServer();
  const emailFor = (name: string) => `${name}-${stamp}@example.test`;

  async function register(organizationName: string, email: string): Promise<void> {
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName, fullName: 'Test Owner', email, password })
      .expect(201);
  }

  async function mintToken(email: string, options: { expiresAt?: Date } = {}): Promise<string> {
    const fresh = tokens.createOpaqueToken();
    const user = await prisma.unscoped.user.findUniqueOrThrow({ where: { email } });
    await prisma.unscoped.emailVerificationToken.create({
      data: {
        userId: user.id,
        tokenHash: fresh.hash,
        expiresAt: options.expiresAt ?? new Date(Date.now() + 3_600_000)
      }
    });
    return fresh.token;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('registers an organization without signing anybody in', async () => {
    const email = emailFor('fresh');
    const res = await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `Fresh Org ${stamp}`, fullName: 'Fresh Owner', email, password })
      .expect(201);

    expect(res.body.status).toBe('verification_required');
    expect(res.body.email).toBe(email);
    expect(res.body.accessToken).toBeUndefined();
    expect(String(res.headers['set-cookie'] ?? '')).not.toContain('nexadesk_at');

    const user = await prisma.unscoped.user.findUniqueOrThrow({ where: { email } });
    expect(user.emailVerifiedAt).toBeNull();
    const issued = await prisma.unscoped.emailVerificationToken.count({ where: { userId: user.id } });
    expect(issued).toBe(1);
  });

  it('refuses the password sign-in until the address is confirmed', async () => {
    const email = emailFor('blocked');
    await register(`Blocked Org ${stamp}`, email);

    const res = await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(403);
    expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    expect(String(res.headers['set-cookie'] ?? '')).not.toContain('nexadesk_at');
  });

  it('confirms the address with a valid link and lets the owner in with every permission', async () => {
    const email = emailFor('confirmed');
    await register(`Confirmed Org ${stamp}`, email);

    const token = await mintToken(email);
    const verified = await request(server()).post('/api/v1/auth/verify-email').send({ token }).expect(200);
    expect(verified.body).toEqual({ status: 'verified', email });

    const login = await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200);
    expect(login.body.membership.roleKey).toBe('owner');
    expect(login.body.permissions.length).toBe(66);

    // The same access token reaches a protected endpoint, so the gate opens on everything.
    await request(server())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .expect(200);
  });

  it('refuses a link that was already used', async () => {
    const email = emailFor('reused');
    await register(`Reused Org ${stamp}`, email);
    const token = await mintToken(email);

    await request(server()).post('/api/v1/auth/verify-email').send({ token }).expect(200);
    const second = await request(server()).post('/api/v1/auth/verify-email').send({ token }).expect(400);
    expect(second.body.error.code).toBe('INVALID_VERIFICATION_TOKEN');
  });

  it('refuses a link that has expired', async () => {
    const email = emailFor('expired');
    await register(`Expired Org ${stamp}`, email);
    const token = await mintToken(email, { expiresAt: new Date(Date.now() - 60_000) });

    const res = await request(server()).post('/api/v1/auth/verify-email').send({ token }).expect(400);
    expect(res.body.error.code).toBe('INVALID_VERIFICATION_TOKEN');
  });

  it('refuses a link that was never issued', async () => {
    const res = await request(server())
      .post('/api/v1/auth/verify-email')
      .send({ token: 'a'.repeat(43) })
      .expect(400);
    expect(res.body.error.code).toBe('INVALID_VERIFICATION_TOKEN');
  });

  it('answers a resend request the same way for an unknown address', async () => {
    const res = await request(server())
      .post('/api/v1/auth/resend-verification')
      .send({ email: `nobody-${stamp}@example.test` })
      .expect(202);
    expect(res.body.status).toBe('accepted');
  });

  it('sends a new link on resend and retires the old one', async () => {
    const email = emailFor('resent');
    await register(`Resent Org ${stamp}`, email);
    const user = await prisma.unscoped.user.findUniqueOrThrow({ where: { email } });
    const first = await mintToken(email);

    // Pretend the first link was sent two minutes ago so the cooldown does not swallow the
    // second request.
    await prisma.unscoped.emailVerificationToken.updateMany({
      where: { userId: user.id },
      data: { createdAt: new Date(Date.now() - 120_000) }
    });

    await request(server()).post('/api/v1/auth/resend-verification').send({ email }).expect(202);
    const issued = await prisma.unscoped.emailVerificationToken.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' }
    });
    // Registration sent one, the test minted one, and the resend added one more.
    expect(issued.length).toBe(3);
    const newest = issued[0];

    // The old link is dead the moment a new one exists.
    const oldLink = await request(server()).post('/api/v1/auth/verify-email').send({ token: first }).expect(400);
    expect(oldLink.body.error.code).toBe('INVALID_VERIFICATION_TOKEN');

    // The newest link was sent by mail, which this environment logs, so the test drives the
    // same row through the service by confirming the address is still unconfirmed and the
    // newest token is the only unused one.
    expect(newest?.usedAt).toBeNull();
    const unused = await prisma.unscoped.emailVerificationToken.count({
      where: { userId: user.id, usedAt: null }
    });
    expect(unused).toBe(1);
  });

  it('does not revive a suspended account when the address is confirmed', async () => {
    const email = emailFor('suspended');
    await register(`Suspended Org ${stamp}`, email);
    const user = await prisma.unscoped.user.findUniqueOrThrow({ where: { email } });
    await prisma.unscoped.user.update({ where: { id: user.id }, data: { status: 'suspended' } });

    const token = await mintToken(email);
    await request(server()).post('/api/v1/auth/verify-email').send({ token }).expect(200);

    const after = await prisma.unscoped.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.emailVerifiedAt).not.toBeNull();
    expect(after.status).toBe('suspended');
    await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(403);
  });

  it('keeps an account that existed before the rule able to sign in', async () => {
    // Accounts created before enforcement were backfilled as confirmed by the migration;
    // this is what an administration account looks like now.
    const email = emailFor('legacy');
    await register(`Legacy Org ${stamp}`, email);
    const user = await prisma.unscoped.user.findUniqueOrThrow({ where: { email } });
    await prisma.unscoped.user.update({
      where: { id: user.id },
      data: { emailVerifiedAt: user.createdAt }
    });

    const login = await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200);
    expect(login.body.membership.roleKey).toBe('owner');
    await request(server())
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .expect(200);
  });

  it('refuses every protected route without a session', async () => {
    await request(server()).get('/api/v1/users').expect(401);
    await request(server()).get('/api/v1/roles').expect(401);
    await request(server()).get('/api/v1/auth/sessions').expect(401);
  });
});
