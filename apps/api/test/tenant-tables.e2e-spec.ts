import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const password = 'Str0ngPassword!x';
const stamp = Date.now();

/**
 * The Phase 3 tables are created together with their policies, so this test proves the
 * policy is really there: one organization writes rows, the other cannot read them, and
 * a query with no tenant context returns nothing at all.
 */
describe('support tables are tenant isolated (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const sent: MailMessage[] = [];
  let orgA: { organizationId: string; userId: string };
  let orgB: { organizationId: string; userId: string };

  const server = () => app.getHttpServer();

  async function register(name: string, email: string): Promise<{ organizationId: string; userId: string }> {
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: name, fullName: 'Table Owner', email, password })
      .expect(201);
    const mail = [...sent].reverse().find((message) => message.to === email);
    const token = /\/verify-email\?token=([A-Za-z0-9_-]+)/.exec(mail?.text ?? '')?.[1] as string;
    await request(server()).post('/api/v1/auth/verify-email').send({ token }).expect(200);
    const user = await prisma.unscoped.user.findUniqueOrThrow({ where: { email } });
    // memberships is tenant data under RLS, so the fixture reads it the way the sign-in
    // flow does: with the user scope set, which the policy allows for a user's own rows.
    const membership = await prisma.withUserScope(user.id, (tx) =>
      tx.membership.findFirstOrThrow({ where: { userId: user.id } })
    );
    return { organizationId: membership.organizationId, userId: user.id };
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

    orgA = await register(`Tables A ${stamp}`, `tables-a-${stamp}@example.test`);
    orgB = await register(`Tables B ${stamp}`, `tables-b-${stamp}@example.test`);
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('a customer written by one organization is invisible to the other', async () => {
    const customer = await prisma.withTenantTransaction(orgA, (tx) =>
      tx.customer.create({
        data: { organizationId: orgA.organizationId, fullName: 'Amina Youssef', email: `amina-${stamp}@example.test` }
      })
    );

    const seenByA = await prisma.withTenantTransaction(orgA, (tx) => tx.customer.findMany());
    expect(seenByA.map((row) => row.id)).toEqual([customer.id]);

    const seenByB = await prisma.withTenantTransaction(orgB, (tx) => tx.customer.findMany());
    expect(seenByB).toHaveLength(0);

    // Reading straight through the connection, with no tenant context, sees nothing.
    const unscoped = await prisma.unscoped.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)::bigint AS count FROM customers
    `;
    expect(Number(unscoped[0]?.count)).toBe(0);
  });

  it('a stored file row is tenant isolated too', async () => {
    const file = await prisma.withTenantTransaction(orgB, (tx) =>
      tx.storedFile.create({
        data: {
          organizationId: orgB.organizationId,
          storageDriver: 'local',
          storageKey: `org-b/${stamp}/note.txt`,
          originalName: 'note.txt',
          mimeType: 'text/plain',
          sizeBytes: 12n,
          checksumSha256: 'a'.repeat(64)
        }
      })
    );

    const seenByB = await prisma.withTenantTransaction(orgB, (tx) => tx.storedFile.findMany());
    expect(seenByB.map((row) => row.id)).toEqual([file.id]);

    const seenByA = await prisma.withTenantTransaction(orgA, (tx) => tx.storedFile.findMany());
    expect(seenByA).toHaveLength(0);
  });

  it('a customer note cannot be read from another organization', async () => {
    const customer = await prisma.withTenantTransaction(orgA, (tx) =>
      tx.customer.findFirstOrThrow({ where: { organizationId: orgA.organizationId } })
    );
    await prisma.withTenantTransaction(orgA, (tx) =>
      tx.customerNote.create({
        data: { organizationId: orgA.organizationId, customerId: customer.id, body: 'Called about the invoice.' }
      })
    );

    const notesForB = await prisma.withTenantTransaction(orgB, (tx) => tx.customerNote.findMany());
    expect(notesForB).toHaveLength(0);
  });

  it('the scoped client still refuses to touch the new tables without a context', async () => {
    await expect(prisma.scoped.customer.findMany()).rejects.toThrow(/Tenant context is required/);
    await expect(prisma.scoped.department.findMany()).rejects.toThrow(/Tenant context is required/);
  });
});
