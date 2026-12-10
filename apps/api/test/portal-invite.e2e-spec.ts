import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';
import { PrismaService } from '../src/database/prisma.service';
import { TokenService } from '../src/modules/auth/token.service';
import { runWithTenant, type TenantContext } from '../src/database/tenant-context';

const ownerPassword = 'Str0ngPassword!x';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
}

describe('portal invite (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokens: TokenService;
  const sent: MailMessage[] = [];
  let owner: Session;
  let customerId: string;

  const server = () => app.getHttpServer();
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const lastLink = (email: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = /token=([A-Za-z0-9_-]+)/.exec(mail?.text ?? '');
    if (!match) throw new Error(`no portal link for ${email}`);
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

    const email = `portal-invite-owner-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `Portal Invite ${stamp}`, fullName: 'Owner', email, password: ownerPassword })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    owner = (await request(server()).post('/api/v1/auth/login').send({ email, password: ownerPassword }).expect(200)).body as Session;

    const customer = await request(server())
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ fullName: 'Portal Person', email: `portal-person-${stamp}@example.test` })
      .expect(201);
    customerId = customer.body.id;
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('gives every organization its own portal role, and keeps it out of the team role list', async () => {
    const roles = await request(server())
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const keys = (roles.body as { key: string }[]).map((role) => role.key);
    expect(keys).not.toContain('portal_customer');

    const portalRole = await runWithTenant(tenantOf(), async () =>
      prisma.scoped.role.findFirst({ where: { key: 'portal_customer' }, include: { rolePermissions: { include: { permission: true } } } })
    );
    expect(portalRole).not.toBeNull();
    expect(portalRole?.isSystem).toBe(true);
    const granted = (portalRole?.rolePermissions ?? []).map((grant) => grant.permission.key).sort();
    expect(granted).toEqual([
      'portal.conversations.view.own',
      'portal.csat.submit',
      'portal.knowledge.view',
      'portal.profile.manage',
      'portal.tickets.create',
      'portal.tickets.reply',
      'portal.tickets.view.own'
    ]);
  });

  it('refuses to hand the portal role to a team member', async () => {
    const portalRole = await runWithTenant(tenantOf(), async () =>
      prisma.scoped.role.findFirst({ where: { key: 'portal_customer' } })
    );
    const response = await request(server())
      .post('/api/v1/invitations')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ email: `wrong-role-${stamp}@example.test`, roleId: portalRole?.id })
      .expect(400);
    expect(JSON.stringify(response.body)).toContain('ROLE_NOT_ASSIGNABLE');
  });

  it('invites the customer to a real account and mails a single-use link', async () => {
    const response = await request(server())
      .post(`/api/v1/customers/${customerId}/portal/invite`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(response.body.created).toBe(true);
    expect(response.body.email).toBe(`portal-person-${stamp}@example.test`);

    const mail = [...sent].reverse().find((message) => message.to === response.body.email);
    expect(mail?.text).toContain('/portal/accept?token=');

    const customer = await runWithTenant(tenantOf(), async () =>
      prisma.scoped.customer.findFirst({ where: { id: customerId } })
    );
    expect(customer?.userId).toBe(response.body.userId);

    // Only the hash is stored; the token in the mail never appears in the row.
    const stored = await runWithTenant(tenantOf(), async () =>
      prisma.scoped.customerAccountToken.findMany({ where: { customerId } })
    );
    const plain = lastLink(response.body.email);
    expect(stored.some((row) => row.tokenHash === tokens.hash(plain))).toBe(true);
    expect(stored.some((row) => row.tokenHash === plain)).toBe(false);
  });

  it('accepts the invite once and refuses the second use', async () => {
    const token = lastLink(`portal-person-${stamp}@example.test`);
    await request(server()).post('/api/v1/portal/accept').send({ token, password: 'PortalPass!2026' }).expect(200);

    const user = await prisma.unscoped.user.findUnique({ where: { email: `portal-person-${stamp}@example.test` } });
    expect(user?.status).toBe('active');
    expect(user?.emailVerifiedAt).not.toBeNull();

    const second = await request(server())
      .post('/api/v1/portal/accept')
      .send({ token, password: 'PortalPass!2026' })
      .expect(400);
    expect(JSON.stringify(second.body)).toContain('PORTAL_TOKEN_USED');
  });

  it('reports the account on the customer screen and revokes access when the team asks', async () => {
    const before = await request(server())
      .get(`/api/v1/customers/${customerId}/portal`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(before.body.linked).toBe(true);
    expect(before.body.status).toBe('active');

    // A fresh invite, then revoke: the pending link must stop working and the account must go.
    await request(server())
      .post(`/api/v1/customers/${customerId}/portal/invite`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const token = lastLink(`portal-person-${stamp}@example.test`);

    await request(server())
      .post(`/api/v1/customers/${customerId}/portal/revoke`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    const after = await request(server())
      .get(`/api/v1/customers/${customerId}/portal`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(after.body.linked).toBe(false);
    expect(after.body.status).toBe('none');

    const refused = await request(server())
      .post('/api/v1/portal/accept')
      .send({ token, password: 'PortalPass!2026' })
      .expect(400);
    expect(JSON.stringify(refused.body)).toContain('PORTAL_TOKEN_USED');
  });

  it('refuses an expired link and an unknown token', async () => {
    const invite = await request(server())
      .post(`/api/v1/customers/${customerId}/portal/invite`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(invite.body.created).toBe(false);

    const token = lastLink(`portal-person-${stamp}@example.test`);
    await runWithTenant(tenantOf(), async () =>
      prisma.scoped.customerAccountToken.updateMany({
        where: { customerId, usedAt: null },
        data: { expiresAt: new Date(Date.now() - 60_000) }
      })
    );
    const expired = await request(server())
      .post('/api/v1/portal/accept')
      .send({ token, password: 'PortalPass!2026' })
      .expect(400);
    expect(JSON.stringify(expired.body)).toContain('PORTAL_TOKEN_EXPIRED');

    const unknown = await request(server())
      .post('/api/v1/portal/accept')
      .send({ token: 'a'.repeat(40), password: 'PortalPass!2026' })
      .expect(400);
    expect(JSON.stringify(unknown.body)).toContain('PORTAL_TOKEN_INVALID');
  });
});
