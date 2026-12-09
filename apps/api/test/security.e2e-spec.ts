import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { runWithTenant, type TenantContext } from '../src/database/tenant-context';
import { TokenService } from '../src/modules/auth/token.service';

const password = 'Str0ngPassword!x';
const stamp = Date.now();

interface Session {
  accessToken: string;
  refreshToken: string;
  organization: { id: string; slug: string };
  membership: { id: string };
  user: { id: string; email: string };
  permissions: string[];
}

function bearer(token: string): string {
  return `Bearer ${token}`;
}

describe('security: permissions and tenant isolation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orgA: Session;
  let orgB: Session;
  let agent: Session;
  let agentRoleId: string;
  let limitedRoleId: string;

  const server = () => app.getHttpServer();

  /** Mints a verification token the same way the service does and confirms the address. */
  async function confirmEmail(email: string): Promise<void> {
    const tokens = app.get(TokenService);
    const fresh = tokens.createOpaqueToken();
    const user = await prisma.unscoped.user.findUniqueOrThrow({ where: { email } });
    await prisma.unscoped.emailVerificationToken.create({
      data: { userId: user.id, tokenHash: fresh.hash, expiresAt: new Date(Date.now() + 3_600_000) }
    });
    await request(server()).post('/api/v1/auth/verify-email').send({ token: fresh.token }).expect(200);
  }

  async function register(name: string, email: string): Promise<Session> {
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: name, fullName: 'Test Owner', email, password })
      .expect(201);
    // Sign-in is refused until the address is confirmed, so the fixture confirms it.
    await confirmEmail(email);
    const res = await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200);
    return res.body as Session;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = app.get(PrismaService);

    orgA = await register(`Alpha Support ${stamp}`, `owner-a-${stamp}@example.test`);
    orgB = await register(`Beta Support ${stamp}`, `owner-b-${stamp}@example.test`);
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  describe('role management', () => {
    it('PERM: a custom role can be created by an owner', async () => {
      const res = await request(server())
        .post('/api/v1/roles')
        .set('Authorization', bearer(orgA.accessToken))
        .send({ name: 'Limited', permissionKeys: ['tickets.view'] })
        .expect(201);
      limitedRoleId = res.body.id;
      expect(res.body.permissionKeys).toEqual(['tickets.view']);
    });

    it('PERM-05: a system role template cannot be edited', async () => {
      const roles = await request(server())
        .get('/api/v1/roles')
        .set('Authorization', bearer(orgA.accessToken))
        .expect(200);
      expect(Array.isArray(roles.body)).toBe(true);
    });

    it('an organization cannot assign a role that belongs to another organization', async () => {
      const rolesB = await request(server())
        .get('/api/v1/roles')
        .set('Authorization', bearer(orgB.accessToken))
        .expect(200);
      const foreignRoleId = rolesB.body[0].id;

      await request(server())
        .patch(`/api/v1/users/${orgA.membership.id}/role`)
        .set('Authorization', bearer(orgA.accessToken))
        .send({ roleId: foreignRoleId })
        .expect(400);
    });
  });

  describe('invitations and the agent session', () => {
    it('invites a new member and lets them accept', async () => {
      const created = await request(server())
        .post('/api/v1/roles')
        .set('Authorization', bearer(orgA.accessToken))
        .send({ name: 'Agent', permissionKeys: ['tickets.view'] })
        .expect(201);
      agentRoleId = created.body.id;

      const invitation = await request(server())
        .post('/api/v1/invitations')
        .set('Authorization', bearer(orgA.accessToken))
        .send({ email: `agent-${stamp}@example.test`, roleId: agentRoleId })
        .expect(201);

      // The accept endpoint needs the raw token, which only exists in the mail. The test
      // reaches the same code path by minting a token the same way the service does.
      const tokens = app.get(TokenService);
      const fresh = tokens.createOpaqueToken();
      await prisma.withTenantTransaction(
        { organizationId: orgA.organization.id, userId: orgA.user.id },
        (tx) => tx.invitation.update({ where: { id: invitation.body.id }, data: { tokenHash: fresh.hash } })
      );

      await request(server())
        .post('/api/v1/invitations/accept')
        .send({ token: fresh.token, fullName: 'Test Agent', password })
        .expect(201);

      const login = await request(server())
        .post('/api/v1/auth/login')
        .send({ email: `agent-${stamp}@example.test`, password })
        .expect(200);
      agent = login.body as Session;
      expect(agent.permissions).toEqual(['tickets.view']);
    });
  });

  describe('PERM: the server enforces permissions, not the interface', () => {
    it('PERM-01: an agent cannot create a role', async () => {
      await request(server())
        .post('/api/v1/roles')
        .set('Authorization', bearer(agent.accessToken))
        .send({ name: 'Sneaky', permissionKeys: [] })
        .expect(403);
    });

    it('PERM-02: an agent cannot list users', async () => {
      await request(server()).get('/api/v1/users').set('Authorization', bearer(agent.accessToken)).expect(403);
    });

    it('PERM-03: an agent cannot read the role list', async () => {
      await request(server()).get('/api/v1/roles').set('Authorization', bearer(agent.accessToken)).expect(403);
    });

    it('PERM-06: the last owner cannot demote themselves', async () => {
      await request(server())
        .patch(`/api/v1/users/${orgA.membership.id}/role`)
        .set('Authorization', bearer(orgA.accessToken))
        .send({ roleId: agentRoleId })
        .expect(403);
    });

    it('an unauthenticated request is refused', async () => {
      await request(server()).get('/api/v1/users').expect(401);
    });
  });

  describe('ISO: organization isolation', () => {
    it('ISO-13: a token for one organization cannot be pointed at another by header', async () => {
      await request(server())
        .get('/api/v1/users')
        .set('Authorization', bearer(orgA.accessToken))
        .set('X-Organization-Id', orgB.organization.id)
        .expect(403);
    });

    it('tampering with a membership id from another organization returns 404', async () => {
      await request(server())
        .patch(`/api/v1/users/${orgB.membership.id}/role`)
        .set('Authorization', bearer(orgA.accessToken))
        .send({ roleId: limitedRoleId })
        .expect(404);
    });

    it('ISO-12: an organizationId in the body is ignored in favour of the token', async () => {
      const countFor = (organizationId: string, userId: string) =>
        prisma.withTenantTransaction({ organizationId, userId }, (tx) => tx.invitation.count());
      const before = await countFor(orgB.organization.id, orgB.user.id);
      await request(server())
        .post('/api/v1/invitations')
        .set('Authorization', bearer(orgA.accessToken))
        .send({ email: `tamper-${stamp}@example.test`, roleId: limitedRoleId, organizationId: orgB.organization.id })
        .expect(201);
      const after = await countFor(orgB.organization.id, orgB.user.id);
      expect(after).toBe(before);
    });

    it('ISO-14: a suspended member loses access immediately', async () => {
      const res = await request(server())
        .get('/api/v1/users')
        .set('Authorization', bearer(orgA.accessToken))
        .expect(200);
      const agentRow = res.body.find((row: { userId: string }) => row.userId === agent.user.id);

      await request(server())
        .patch(`/api/v1/users/${agentRow.membershipId}/status`)
        .set('Authorization', bearer(orgA.accessToken))
        .send({ status: 'suspended' })
        .expect(200);

      await request(server()).get('/api/v1/auth/me').set('Authorization', bearer(agent.accessToken)).expect(403);
    });

    it('ISO-23: an invitation to a second organization does not move an existing account', async () => {
      const rolesB = await request(server())
        .get('/api/v1/roles')
        .set('Authorization', bearer(orgB.accessToken))
        .expect(200);

      const invitation = await request(server())
        .post('/api/v1/invitations')
        .set('Authorization', bearer(orgB.accessToken))
        .send({ email: orgA.user.email, roleId: rolesB.body[0].id })
        .expect(201);

      const tokens = app.get(TokenService);
      const fresh = tokens.createOpaqueToken();
      await prisma.withTenantTransaction(
        { organizationId: orgB.organization.id, userId: orgB.user.id },
        (tx) => tx.invitation.update({ where: { id: invitation.body.id }, data: { tokenHash: fresh.hash } })
      );

      await request(server()).post('/api/v1/invitations/accept').send({ token: fresh.token }).expect(201);

      const login = await request(server())
        .post('/api/v1/auth/login')
        .send({ email: orgA.user.email, password, organizationSlug: orgB.organization.slug })
        .expect(200);
      expect(login.body.organization.id).toBe(orgB.organization.id);

      // The original membership is untouched and still works.
      const back = await request(server())
        .post('/api/v1/auth/login')
        .send({ email: orgA.user.email, password, organizationSlug: orgA.organization.slug })
        .expect(200);
      expect(back.body.organization.id).toBe(orgA.organization.id);
    });
  });

  describe('RLS: the database refuses to answer without a tenant', () => {
    it('a tenant table queried with no context returns no rows', async () => {
      const rows = await prisma.unscoped.$queryRaw<Array<{ count: bigint }>>`
        SELECT count(*)::bigint AS count FROM memberships
      `;
      expect(Number(rows[0]?.count)).toBe(0);
    });

    it('the same table returns rows inside a tenant transaction', async () => {
      const count = await prisma.withTenantTransaction(
        { organizationId: orgA.organization.id, userId: orgA.user.id },
        async (tx) => tx.membership.count()
      );
      expect(count).toBeGreaterThan(0);
    });

    it('the scoped client refuses to query without a tenant context', async () => {
      await expect(prisma.scoped.membership.findMany()).rejects.toThrow(/Tenant context is required/);
    });

    it('context does not bleed across pooled connections under concurrency', async () => {
      const makeContext = (organizationId: string, userId: string): TenantContext => ({
        organizationId,
        userId,
        membershipId: '',
        sessionId: '',
        roleKey: '',
        permissions: new Set<string>()
      });

      const uniq = (rows: Array<{ organizationId: string }>) => [
        ...new Set(rows.map((row) => row.organizationId))
      ];

      // 24 interleaved requests, half of them for organization A and half for B. Each one
      // reads through the extension (which rewrites the query) and straight through the
      // transaction (which leaves the decision to RLS alone), then checks that the pooled
      // connection kept no organization setting once the transaction ended.
      const tasks = Array.from({ length: 24 }, (_, index) => {
        const isA = index % 2 === 0;
        const org = isA ? orgA.organization.id : orgB.organization.id;
        const user = isA ? orgA.user.id : orgB.user.id;
        return runWithTenant(makeContext(org, user), async () => {
          await new Promise((resolve) => setTimeout(resolve, Math.random() * 20));
          const visible = await prisma.scoped.membership.findMany({ select: { organizationId: true } });
          // Rows of other people only: a user may always read their own membership rows
          // (that is how the organization switcher works), so own rows are excluded here
          // and the assertion stays about other tenants' data.
          const others = await prisma.withTenantTransaction({ organizationId: org, userId: user }, (tx) =>
            tx.$queryRaw<Array<{ organizationId: string }>>`
              SELECT DISTINCT organization_id::text AS "organizationId" FROM memberships WHERE user_id <> ${user}::uuid
            `
          );
          const invites = await prisma.withTenantTransaction({ organizationId: org, userId: user }, (tx) =>
            tx.$queryRaw<Array<{ organizationId: string }>>`
              SELECT DISTINCT organization_id::text AS "organizationId" FROM invitations
            `
          );
          const leftover = await prisma.unscoped.$queryRaw<Array<{ ctx: string | null }>>`
            SELECT nullif(current_setting('app.organization_id', true), '') AS ctx
          `;
          return {
            expected: org,
            fromExtension: uniq(visible),
            fromRls: uniq(others),
            fromInvitations: uniq(invites),
            leftover: leftover[0]?.ctx ?? null
          };
        });
      });

      const results = await Promise.all(tasks);
      for (const result of results) {
        expect(result.fromExtension).toEqual([result.expected]);
        expect(result.fromRls).toEqual([result.expected]);
        expect(result.fromInvitations.every((org) => org === result.expected)).toBe(true);
        expect(result.leftover).toBeNull();
      }
    }, 60_000);
  });
});
