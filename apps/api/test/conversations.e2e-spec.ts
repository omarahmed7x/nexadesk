import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const ownerPassword = 'Str0ngPassword!x';
const memberPassword = 'Str0ngPassword!y';
const stamp = Date.now();

interface Session {
  accessToken: string;
  organization: { id: string; slug: string };
  permissions: string[];
  membership: { id: string };
}

describe('conversations (e2e)', () => {
  let app: INestApplication;
  const sent: MailMessage[] = [];
  let ownerA: Session;
  let ownerB: Session;
  let member: Session;
  let customerId: string;
  let ticketId: string;

  const server = () => app.getHttpServer();
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const tokenFrom = (email: string, path: string): string => {
    const mail = [...sent].reverse().find((message) => message.to === email);
    const match = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
    if (!match) throw new Error(`no ${path} token for ${email}`);
    return match[1] as string;
  };

  async function register(name: string, email: string): Promise<Session> {
    await request(server())
      .post('/api/v1/auth/register')
      .send({ organizationName: name, fullName: 'Owner', email, password: ownerPassword })
      .expect(201);
    await request(server()).post('/api/v1/auth/verify-email').send({ token: tokenFrom(email, '/verify-email') }).expect(200);
    const login = await request(server()).post('/api/v1/auth/login').send({ email, password: ownerPassword }).expect(200);
    return login.body as Session;
  }

  async function createConversation(token: string, extra: Record<string, unknown> = {}) {
    const response = await request(server())
      .post('/api/v1/conversations')
      .set(bearer(token))
      .send({ subject: 'Order 4421', customerId, ...extra })
      .expect(201);
    return response.body as { id: string; status: string; customerName: string | null; participants: { name: string }[] };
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

    ownerA = await register(`Conversations A ${stamp}`, `conv-a-${stamp}@example.test`);
    ownerB = await register(`Conversations B ${stamp}`, `conv-b-${stamp}@example.test`);

    const customer = await request(server())
      .post('/api/v1/customers')
      .set(bearer(ownerA.accessToken))
      .send({ fullName: 'Mona Abdelrahman', email: `mona-${stamp}@example.test` })
      .expect(201);
    customerId = customer.body.id;

    const ticket = await request(server())
      .post('/api/v1/tickets')
      .set(bearer(ownerA.accessToken))
      .send({ subject: 'Order 4421 missing', description: 'The order never arrived.', customerId })
      .expect(201);
    ticketId = ticket.body.id;

    // A second member in the same organization, with exactly the permissions a support
    // agent needs to take part in a conversation.
    const role = await request(server())
      .post('/api/v1/roles')
      .set(bearer(ownerA.accessToken))
      .send({
        name: `Conversation agent ${stamp}`,
        permissionKeys: ['conversations.view', 'conversations.create']
      })
      .expect(201);

    const memberEmail = `conv-member-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/invitations')
      .set(bearer(ownerA.accessToken))
      .send({ email: memberEmail, roleId: role.body.id })
      .expect(201);
    await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token: tokenFrom(memberEmail, '/accept-invitation'), fullName: 'Sara Agent', password: memberPassword })
      .expect(201);
    const login = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: memberEmail, password: memberPassword })
      .expect(200);
    member = login.body as Session;
  }, 90_000);

  afterAll(async () => {
    await app.close();
  });

  it('opens a conversation for a customer and lists it with no unread messages', async () => {
    const conversation = await createConversation(ownerA.accessToken);
    expect(conversation.status).toBe('open');
    expect(conversation.customerName).toBe('Mona Abdelrahman');
    expect(conversation.participants.map((person) => person.name).sort()).toEqual(['Mona Abdelrahman', 'Owner']);

    const list = await request(server())
      .get('/api/v1/conversations')
      .set(bearer(ownerA.accessToken))
      .expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].id).toBe(conversation.id);
    expect(list.body.items[0].unreadCount).toBe(0);
  });

  it('stores a message once even when the same clientMessageId is sent twice', async () => {
    const conversation = await createConversation(ownerA.accessToken);
    const clientMessageId = `client-${stamp}-1`;

    const first = await request(server())
      .post(`/api/v1/conversations/${conversation.id}/messages`)
      .set(bearer(ownerA.accessToken))
      .send({ body: 'We are checking the order now.', clientMessageId })
      .expect(201);
    expect(first.body.duplicate).toBe(false);

    const second = await request(server())
      .post(`/api/v1/conversations/${conversation.id}/messages`)
      .set(bearer(ownerA.accessToken))
      .send({ body: 'We are checking the order now.', clientMessageId })
      .expect(201);
    expect(second.body.duplicate).toBe(true);
    expect(second.body.message.id).toBe(first.body.message.id);

    const messages = await request(server())
      .get(`/api/v1/conversations/${conversation.id}/messages`)
      .set(bearer(ownerA.accessToken))
      .expect(200);
    expect(messages.body.items).toHaveLength(1);
    expect(messages.body.items[0].senderName).toBe('Owner');
  });

  it('counts a message for everyone else and clears the count when it is read', async () => {
    const conversation = await createConversation(ownerA.accessToken);
    const before = await request(server())
      .get('/api/v1/conversations')
      .set(bearer(member.accessToken))
      .expect(200);
    const unreadBefore = before.body.unreadTotal as number;
    // The member opens the thread once, which creates their read-state row.
    await request(server())
      .post(`/api/v1/conversations/${conversation.id}/read`)
      .set(bearer(member.accessToken))
      .send({ lastMessageId: null })
      .expect(201);

    const sentMessage = await request(server())
      .post(`/api/v1/conversations/${conversation.id}/messages`)
      .set(bearer(ownerA.accessToken))
      .send({ body: 'Please confirm the delivery address.' })
      .expect(201);

    const memberList = await request(server())
      .get('/api/v1/conversations')
      .set(bearer(member.accessToken))
      .expect(200);
    const row = memberList.body.items.find((item: { id: string }) => item.id === conversation.id);
    expect(row.unreadCount).toBe(1);
    expect(memberList.body.unreadTotal).toBe(unreadBefore + 1);

    const onlyUnread = await request(server())
      .get('/api/v1/conversations?unreadOnly=true')
      .set(bearer(member.accessToken))
      .expect(200);
    expect(onlyUnread.body.items.map((item: { id: string }) => item.id)).toContain(conversation.id);

    await request(server())
      .post(`/api/v1/conversations/${conversation.id}/read`)
      .set(bearer(member.accessToken))
      .send({ lastMessageId: sentMessage.body.message.id })
      .expect(201);

    const afterRead = await request(server())
      .get('/api/v1/conversations')
      .set(bearer(member.accessToken))
      .expect(200);
    const cleared = afterRead.body.items.find((item: { id: string }) => item.id === conversation.id);
    expect(cleared.unreadCount).toBe(0);
  });

  it('attaches a file to a message, serves it back, and refuses a file from another thread', async () => {
    const conversation = await createConversation(ownerA.accessToken);
    const other = await createConversation(ownerA.accessToken);

    const upload = await request(server())
      .post(`/api/v1/conversations/${conversation.id}/attachments`)
      .set(bearer(ownerA.accessToken))
      .attach('file', Buffer.from('attachment body'), 'notes.txt')
      .expect(201);
    expect(upload.body.fileId).toBeTruthy();

    const sent = await request(server())
      .post(`/api/v1/conversations/${conversation.id}/messages`)
      .set(bearer(ownerA.accessToken))
      .send({ body: 'With a file', fileIds: [upload.body.fileId] })
      .expect(201);
    expect(sent.body.message.attachments).toHaveLength(1);
    expect(sent.body.message.attachments[0].originalName).toBe('notes.txt');

    const listed = await request(server())
      .get(`/api/v1/conversations/${conversation.id}/messages`)
      .set(bearer(ownerA.accessToken))
      .expect(200);
    const row = (listed.body.items as Array<{ id: string; attachments: { id: string }[] }>).find(
      (item) => item.id === sent.body.message.id
    );
    expect(row?.attachments).toHaveLength(1);

    const attachmentId = row?.attachments[0]?.id as string;
    const download = await request(server())
      .get(`/api/v1/conversations/${conversation.id}/attachments/${attachmentId}/download`)
      .set(bearer(ownerA.accessToken))
      .expect(200);
    expect(download.text).toBe('attachment body');

    await request(server())
      .post(`/api/v1/conversations/${other.id}/messages`)
      .set(bearer(ownerA.accessToken))
      .send({ body: 'Borrowed file', fileIds: [upload.body.fileId] })
      .expect(404);
  });

  it('links a conversation to a ticket and refuses a customer that does not match it', async () => {
    const linked = await createConversation(ownerA.accessToken, { ticketId });
    const detail = await request(server())
      .get(`/api/v1/conversations/${linked.id}`)
      .set(bearer(ownerA.accessToken))
      .expect(200);
    expect(detail.body.ticketId).toBe(ticketId);
    expect(detail.body.ticketNumber).toMatch(/^[A-Z0-9]+-\d+$/);

    const otherCustomer = await request(server())
      .post('/api/v1/customers')
      .set(bearer(ownerA.accessToken))
      .send({ fullName: 'Someone Else', email: `else-${stamp}@example.test` })
      .expect(201);

    const refused = await request(server())
      .post('/api/v1/conversations')
      .set(bearer(ownerA.accessToken))
      .send({ subject: 'Wrong customer', customerId: otherCustomer.body.id, ticketId })
      .expect(400);
    expect(refused.body.error.code).toBe('TICKET_CUSTOMER_MISMATCH');
  });

  it('assigns a conversation to a member, and closing it refuses further messages', async () => {
    const conversation = await createConversation(ownerA.accessToken);
    const assigned = await request(server())
      .post(`/api/v1/conversations/${conversation.id}/assign`)
      .set(bearer(ownerA.accessToken))
      .send({ membershipId: member.membership.id })
      .expect(201);
    expect(assigned.body.assignedMembershipId).toBe(member.membership.id);
    expect(assigned.body.assignedName).toBe('Sara Agent');

    const closed = await request(server())
      .post(`/api/v1/conversations/${conversation.id}/close`)
      .set(bearer(ownerA.accessToken))
      .expect(201);
    expect(closed.body.status).toBe('closed');

    const refused = await request(server())
      .post(`/api/v1/conversations/${conversation.id}/messages`)
      .set(bearer(ownerA.accessToken))
      .send({ body: 'One more thing' })
      .expect(409);
    expect(refused.body.error.code).toBe('CONVERSATION_CLOSED');
  });

  it('never shows another organization’s conversation or lets it be written to', async () => {
    const conversation = await createConversation(ownerA.accessToken);

    await request(server())
      .get(`/api/v1/conversations/${conversation.id}`)
      .set(bearer(ownerB.accessToken))
      .expect(404);
    await request(server())
      .get(`/api/v1/conversations/${conversation.id}/messages`)
      .set(bearer(ownerB.accessToken))
      .expect(404);
    await request(server())
      .post(`/api/v1/conversations/${conversation.id}/messages`)
      .set(bearer(ownerB.accessToken))
      .send({ body: 'Injecting a message' })
      .expect(404);
    await request(server())
      .post(`/api/v1/conversations/${conversation.id}/read`)
      .set(bearer(ownerB.accessToken))
      .send({ lastMessageId: null })
      .expect(404);
    await request(server())
      .post(`/api/v1/conversations/${conversation.id}/close`)
      .set(bearer(ownerB.accessToken))
      .expect(404);

    const otherList = await request(server())
      .get('/api/v1/conversations')
      .set(bearer(ownerB.accessToken))
      .expect(200);
    expect(otherList.body.total).toBe(0);
  });

  it('tells the other members about a new message, and lets them clear it', async () => {
    const conversation = await createConversation(ownerA.accessToken);
    await request(server())
      .post(`/api/v1/conversations/${conversation.id}/read`)
      .set(bearer(member.accessToken))
      .send({ lastMessageId: null })
      .expect(201);

    const before = await request(server())
      .get('/api/v1/notifications/unread-count')
      .set(bearer(member.accessToken))
      .expect(200);

    await request(server())
      .post(`/api/v1/conversations/${conversation.id}/messages`)
      .set(bearer(ownerA.accessToken))
      .send({ body: 'A message that should raise a notification.' })
      .expect(201);

    const list = await request(server())
      .get('/api/v1/notifications')
      .set(bearer(member.accessToken))
      .expect(200);
    expect(list.body.unreadCount).toBe(before.body.unreadCount + 1);
    const notification = list.body.items[0];
    expect(notification.type).toBe('conversation_message');
    expect(notification.titleKey).toBe('notifications.conversationMessage');
    expect(notification.entityId).toBe(conversation.id);

    // The sender is never notified about their own message.
    const senderList = await request(server())
      .get('/api/v1/notifications')
      .set(bearer(ownerA.accessToken))
      .expect(200);
    expect(senderList.body.items.some((item: { entityId: string | null }) => item.entityId === conversation.id)).toBe(false);

    await request(server())
      .patch(`/api/v1/notifications/${notification.id}/read`)
      .set(bearer(member.accessToken))
      .expect(200);
    const afterRead = await request(server())
      .get('/api/v1/notifications/unread-count')
      .set(bearer(member.accessToken))
      .expect(200);
    expect(afterRead.body.unreadCount).toBe(before.body.unreadCount);

    // Another organization cannot read or clear a notification it does not own.
    await request(server())
      .patch(`/api/v1/notifications/${notification.id}/read`)
      .set(bearer(ownerB.accessToken))
      .expect(404);
    await request(server())
      .delete(`/api/v1/notifications/${notification.id}`)
      .set(bearer(ownerB.accessToken))
      .expect(404);
  });
});
