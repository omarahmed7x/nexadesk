import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const password = 'Str0ngPassword!x';
const memberPassword = 'Str0ngPassword!y';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string };
  membership: { id: string };
}

/**
 * docs/05-permissions.md separates `tickets.assign` (hand a ticket to anybody) from
 * `tickets.assign.self` (take it yourself). Both keys were in the catalogue, but the endpoint
 * demanded the broad one, so a holder of only the narrow right could not use it at all.
 */
describe('ticket assign self (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let owner: Session;
  let ticketId = '';

  const server = () => app.getHttpServer();
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };
  const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });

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

    const email = `assign-owner-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: `Assign ${stamp}`, fullName: 'Owner', email, password })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    owner = (await request(server()).post('/api/v1/auth/login').send({ email, password }).expect(200)).body as Session;

    const customer = await request(server())
      .post('/api/v1/customers')
      .set(auth(owner))
      .send({ fullName: 'Assign Customer', email: `assign-customer-${stamp}@example.test` })
      .expect(201);
    const ticket = await request(server())
      .post('/api/v1/tickets')
      .set(auth(owner))
      .send({ subject: 'Assign me', description: 'A ticket to take.', customerId: customer.body.id })
      .expect(201);
    ticketId = ticket.body.id as string;
  }, 90_000);

  afterAll(async () => {
    await app.close();
  });

  let roleSeq = 0;

  async function joinWithRole(permissionKeys: string[]): Promise<Session> {
    roleSeq += 1;
    const role = await request(server())
      .post('/api/v1/roles')
      .set(auth(owner))
      .send({ name: `Self only ${stamp}-${roleSeq}`, permissionKeys })
      .expect(201);

    const email = `self-${roleSeq}-${stamp}@example.test`;
    await request(server()).post('/api/v1/invitations').set(auth(owner)).send({ email, roleId: role.body.id }).expect(201);
    const token = tokenFrom(email, '/accept-invitation');
    await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token, fullName: 'Self Only', password: memberPassword })
      .expect(201);
    return (await request(server()).post('/api/v1/auth/login').send({ email, password: memberPassword }).expect(200))
      .body as Session;
  }

  it('lets a holder of tickets.assign.self take the ticket, but not hand it to somebody else', async () => {
    // `tickets.view.all` keeps this test about the assign right, not about the data scope.
    const member = await joinWithRole(['tickets.view', 'tickets.view.all', 'tickets.assign.self']);

    const mine = await request(server())
      .patch(`/api/v1/tickets/${ticketId}/assign`)
      .set(auth(member))
      .send({ membershipId: member.membership.id })
      .expect(200);
    expect(mine.body.assignedMembershipId).toBe(member.membership.id);

    const toSomebodyElse = await request(server())
      .patch(`/api/v1/tickets/${ticketId}/assign`)
      .set(auth(member))
      .send({ membershipId: owner.membership.id })
      .expect(403);
    expect(toSomebodyElse.body.error.code).toBe('PERMISSION_DENIED');
  });

  it('still lets a holder of tickets.assign hand the ticket to anybody', async () => {
    const manager = await joinWithRole(['tickets.view', 'tickets.view.all', 'tickets.assign']);
    const assigned = await request(server())
      .patch(`/api/v1/tickets/${ticketId}/assign`)
      .set(auth(manager))
      .send({ membershipId: owner.membership.id })
      .expect(200);
    expect(assigned.body.assignedMembershipId).toBe(owner.membership.id);
  });

  it('refuses a member with neither right', async () => {
    const viewer = await joinWithRole(['tickets.view', 'tickets.view.all']);
    await request(server())
      .patch(`/api/v1/tickets/${ticketId}/assign`)
      .set(auth(viewer))
      .send({ membershipId: viewer.membership.id })
      .expect(403);
  });
});
