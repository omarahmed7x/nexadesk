import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const ownerPassword = 'Str0ngPassword!x';
const memberPassword = 'MemberPass!2026x';
const stamp = Date.now();

const linkToken = (text: string, path: string): string => {
  const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(text);
  if (!match) throw new Error(`no ${path} token in: ${text}`);
  return match[1] as string;
};

/**
 * The five onboarding journeys Omar asked to see tested, each driven through the mail the
 * server actually produced rather than a token the test invented.
 */
describe('onboarding journeys (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const sent: MailMessage[] = [];

  const server = () => app.getHttpServer();
  const emailFor = (name: string) => `${name}-${stamp}@example.test`;
  const lastMailTo = (email: string): MailMessage => {
    const found = [...sent].reverse().find((message) => message.to === email);
    if (!found) throw new Error(`no mail sent to ${email}`);
    return found;
  };

  async function registerOwner(organizationName: string, email: string): Promise<void> {
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName, fullName: 'Journey Owner', email, password: ownerPassword })
      .expect(201);
  }

  /** Signs an owner in the only way the product allows: confirm first, then sign in. */
  async function signedInOwner(email: string): Promise<{ accessToken: string; organization: { id: string } }> {
    const token = linkToken(lastMailTo(email).text, '/verify-email');
    await request(server()).post('/api/v1/auth/verify-email').send({ token }).expect(200);
    const login = await request(server()).post('/api/v1/auth/login').send({ email, password: ownerPassword }).expect(200);
    return login.body as { accessToken: string; organization: { id: string } };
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
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('1. a new user registers, confirms from the link that was sent, and signs in', async () => {
    const email = emailFor('journey-new');
    await registerOwner(`Journey New ${stamp}`, email);

    const mail = lastMailTo(email);
    expect(mail.subject).toContain('confirm your email');
    const token = linkToken(mail.text, '/verify-email');

    // Before confirming, the password is right and the door is still shut.
    const blocked = await request(server()).post('/api/v1/auth/login').send({ email, password: ownerPassword }).expect(403);
    expect(blocked.body.error.code).toBe('EMAIL_NOT_VERIFIED');

    const verified = await request(server()).post('/api/v1/auth/verify-email').send({ token }).expect(200);
    expect(verified.body).toEqual({ status: 'verified', email });

    const login = await request(server()).post('/api/v1/auth/login').send({ email, password: ownerPassword }).expect(200);
    expect(login.body.membership.roleKey).toBe('owner');
    expect(login.body.permissions.length).toBe(66);
  });

  it('2. an invited user accepts the invitation and signs straight in, with no second confirmation', async () => {
    const ownerEmail = emailFor('journey-inviter');
    await registerOwner(`Journey Invite ${stamp}`, ownerEmail);
    const owner = await signedInOwner(ownerEmail);

    const memberEmail = emailFor('journey-member');
    const roles = await request(server())
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const agentRole = (roles.body as Array<{ id: string; key: string }>).find((role) => role.key === 'agent');
    expect(agentRole).toBeDefined();

    await request(server())
      .post('/api/v1/invitations')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ email: memberEmail, roleId: agentRole?.id })
      .expect(201);

    const inviteToken = linkToken(lastMailTo(memberEmail).text, '/accept-invitation');
    const accepted = await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token: inviteToken, fullName: 'Journey Member', password: memberPassword })
      .expect(201);
    expect(accepted.body.email).toBe(memberEmail);

    // Accepting the invitation already proved the address, so no verification mail was sent
    // and the sign-in works immediately.
    expect(sent.filter((message) => message.to === memberEmail && message.text.includes('/verify-email'))).toHaveLength(0);
    const login = await request(server()).post('/api/v1/auth/login').send({ email: memberEmail, password: memberPassword }).expect(200);
    expect(login.body.membership.roleKey).toBe('agent');

    const user = await prisma.unscoped.user.findUniqueOrThrow({ where: { email: memberEmail } });
    expect(user.emailVerifiedAt).not.toBeNull();
  });

  it('3. a suspended user confirms the address and is still refused, and stays suspended', async () => {
    const email = emailFor('journey-suspended');
    await registerOwner(`Journey Suspended ${stamp}`, email);
    const user = await prisma.unscoped.user.findUniqueOrThrow({ where: { email } });
    await prisma.unscoped.user.update({ where: { id: user.id }, data: { status: 'suspended' } });

    const token = linkToken(lastMailTo(email).text, '/verify-email');
    await request(server()).post('/api/v1/auth/verify-email').send({ token }).expect(200);

    const after = await prisma.unscoped.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.emailVerifiedAt).not.toBeNull();
    expect(after.status).toBe('suspended');

    const login = await request(server()).post('/api/v1/auth/login').send({ email, password: ownerPassword }).expect(403);
    expect(login.body.error.code).toBe('ACCOUNT_DISABLED');
  });

  it('4a. an invitation link that has expired is refused', async () => {
    const ownerEmail = emailFor('journey-expiry-owner');
    await registerOwner(`Journey Expiry ${stamp}`, ownerEmail);
    const owner = await signedInOwner(ownerEmail);

    const memberEmail = emailFor('journey-expired-invite');
    const roles = await request(server())
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const agentRole = (roles.body as Array<{ id: string; key: string }>).find((role) => role.key === 'agent');

    await request(server())
      .post('/api/v1/invitations')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ email: memberEmail, roleId: agentRole?.id })
      .expect(201);
    const inviteToken = linkToken(lastMailTo(memberEmail).text, '/accept-invitation');

    // Move the invitation's expiry into the past through the tenant-scoped client, the same
    // way the application would touch the row.
    const ownerRow = await prisma.unscoped.user.findUniqueOrThrow({ where: { email: ownerEmail } });
    await prisma.withTenantTransaction(
      { organizationId: owner.organization.id, userId: ownerRow.id },
      (tx) =>
        tx.invitation.updateMany({
          where: { email: memberEmail },
          data: { expiresAt: new Date(Date.now() - 60_000) }
        })
    );

    const refused = await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token: inviteToken, fullName: 'Late Member', password: memberPassword })
      .expect(400);
    expect(refused.body.error.code).toBe('INVALID_INVITATION');
  });

  it('4b. an invitation link that was already used is refused', async () => {
    const ownerEmail = emailFor('journey-reuse-owner');
    await registerOwner(`Journey Reuse ${stamp}`, ownerEmail);
    const owner = await signedInOwner(ownerEmail);

    const memberEmail = emailFor('journey-reused-invite');
    const roles = await request(server())
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const agentRole = (roles.body as Array<{ id: string; key: string }>).find((role) => role.key === 'agent');

    await request(server())
      .post('/api/v1/invitations')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ email: memberEmail, roleId: agentRole?.id })
      .expect(201);
    const inviteToken = linkToken(lastMailTo(memberEmail).text, '/accept-invitation');

    await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token: inviteToken, fullName: 'Once Member', password: memberPassword })
      .expect(201);

    const second = await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token: inviteToken, fullName: 'Once Member', password: memberPassword })
      .expect(400);
    expect(second.body.error.code).toBe('INVALID_INVITATION');
  });

  it('5. resending the confirmation email sends a link that works and kills the previous one', async () => {
    const email = emailFor('journey-resend');
    await registerOwner(`Journey Resend ${stamp}`, email);
    const firstToken = linkToken(lastMailTo(email).text, '/verify-email');

    const user = await prisma.unscoped.user.findUniqueOrThrow({ where: { email } });
    // The cooldown is one minute; age the first link so the resend is not swallowed.
    await prisma.unscoped.emailVerificationToken.updateMany({
      where: { userId: user.id },
      data: { createdAt: new Date(Date.now() - 120_000) }
    });

    await request(server()).post('/api/v1/auth/resend-verification').send({ email }).expect(202);
    const secondToken = linkToken(lastMailTo(email).text, '/verify-email');
    expect(secondToken).not.toBe(firstToken);

    const stale = await request(server()).post('/api/v1/auth/verify-email').send({ token: firstToken }).expect(400);
    expect(stale.body.error.code).toBe('INVALID_VERIFICATION_TOKEN');

    await request(server()).post('/api/v1/auth/verify-email').send({ token: secondToken }).expect(200);
    await request(server()).post('/api/v1/auth/login').send({ email, password: ownerPassword }).expect(200);
  });

  it('5b. resend inside the cooldown sends nothing and still answers the same way', async () => {
    const email = emailFor('journey-cooldown');
    await registerOwner(`Journey Cooldown ${stamp}`, email);
    const before = sent.filter((message) => message.to === email).length;

    await request(server()).post('/api/v1/auth/resend-verification').send({ email }).expect(202);
    const after = sent.filter((message) => message.to === email).length;
    expect(after).toBe(before);
  });
});
