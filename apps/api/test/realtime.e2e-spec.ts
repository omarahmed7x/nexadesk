import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import Redis from 'ioredis';
import request from 'supertest';
import { io as ioClient, type Socket } from 'socket.io-client';
import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail/mail.service';

const ownerPassword = 'Str0ngPassword!x';
const memberPassword = 'Str0ngPassword!y';
const stamp = Date.now();

interface Session {
  accessToken: string;
  user: { id: string };
  organization: { id: string; slug: string };
  membership: { id: string };
}

describe('realtime (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  const sent: MailMessage[] = [];
  const sockets: Socket[] = [];
  let ownerA: Session;
  let ownerB: Session;
  let member: Session;
  let customerId: string;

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

  const connect = (token: string): Promise<Socket> =>
    new Promise((resolve, reject) => {
      const socket = ioClient(`${baseUrl}/realtime`, {
        auth: { token },
        transports: ['websocket'],
        forceNew: true,
        reconnection: false
      });
      sockets.push(socket);
      const timer = setTimeout(() => reject(new Error('socket did not become ready')), 5000);
      socket.on('realtime:ready', () => {
        clearTimeout(timer);
        resolve(socket);
      });
      socket.on('realtime:error', (payload: { code: string }) => {
        clearTimeout(timer);
        reject(new Error(`refused: ${payload.code}`));
      });
      socket.on('connect_error', (error: Error) => {
        clearTimeout(timer);
        reject(error);
      });
    });

  const emit = (socket: Socket, event: string, payload: unknown): Promise<any> =>
    new Promise((resolve) => socket.emit(event, payload, resolve));

  const waitFor = (socket: Socket, event: string, predicate: (payload: any) => boolean = () => true): Promise<any> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.off(event, handler);
        reject(new Error(`timed out waiting for ${event}`));
      }, 5000);
      const handler = (payload: any) => {
        if (!predicate(payload)) return;
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(payload);
      };
      socket.on(event, handler);
    });

  async function createConversation(): Promise<string> {
    const response = await request(server())
      .post('/api/v1/conversations')
      .set(bearer(ownerA.accessToken))
      .send({ subject: 'Live thread', customerId })
      .expect(201);
    return response.body.id as string;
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
    await app.listen(0, '127.0.0.1');
    const address = server().address() as { port: number };
    baseUrl = `http://127.0.0.1:${address.port}`;

    ownerA = await register(`Realtime A ${stamp}`, `rt-a-${stamp}@example.test`);
    ownerB = await register(`Realtime B ${stamp}`, `rt-b-${stamp}@example.test`);

    const customer = await request(server())
      .post('/api/v1/customers')
      .set(bearer(ownerA.accessToken))
      .send({ fullName: 'Live Customer', email: `live-${stamp}@example.test` })
      .expect(201);
    customerId = customer.body.id;

    const role = await request(server())
      .post('/api/v1/roles')
      .set(bearer(ownerA.accessToken))
      .send({
        name: `Realtime agent ${stamp}`,
        permissionKeys: ['conversations.view', 'conversations.create']
      })
      .expect(201);
    const memberEmail = `rt-member-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/invitations')
      .set(bearer(ownerA.accessToken))
      .send({ email: memberEmail, roleId: role.body.id })
      .expect(201);
    await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token: tokenFrom(memberEmail, '/accept-invitation'), fullName: 'Live Agent', password: memberPassword })
      .expect(201);
    const login = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: memberEmail, password: memberPassword })
      .expect(200);
    member = login.body as Session;
  }, 90_000);

  afterAll(async () => {
    for (const socket of sockets) socket.close();
    await app.close();
  });

  it('refuses a socket that arrives without a token', async () => {
    await expect(connect('')).rejects.toThrow(/refused|connect_error|socket did not become ready/);
  });

  it('accepts a valid token and reports who is online in the organization', async () => {
    const socket = await connect(ownerA.accessToken);
    const pong = await emit(socket, 'presence:ping', {});
    expect(pong.ok).toBe(true);
    expect(pong.online).toContain(ownerA.user.id);
    socket.close();
  });

  it('delivers a message to another member in the same thread, live', async () => {
    const conversationId = await createConversation();
    const sender = await connect(ownerA.accessToken);
    const reader = await connect(member.accessToken);

    expect((await emit(sender, 'conversation:join', { conversationId })).ok).toBe(true);
    expect((await emit(reader, 'conversation:join', { conversationId })).ok).toBe(true);

    const received = waitFor(reader, 'message:new', (payload) => payload.conversationId === conversationId);
    const ack = await emit(sender, 'message:send', {
      conversationId,
      clientMessageId: `live-${stamp}-1`,
      body: 'This arrives over the socket.'
    });
    expect(ack.ok).toBe(true);
    expect(ack.duplicate).toBe(false);

    const event = await received;
    expect(event.message.body).toBe('This arrives over the socket.');
    expect(event.message.senderName).toBe('Owner');

    sender.close();
    reader.close();
  });

  it('delivers a message written over REST to an open socket, live', async () => {
    const conversationId = await createConversation();
    const reader = await connect(member.accessToken);
    expect((await emit(reader, 'conversation:join', { conversationId })).ok).toBe(true);

    const received = waitFor(reader, 'message:new', (payload) => payload.conversationId === conversationId);
    await request(server())
      .post(`/api/v1/conversations/${conversationId}/messages`)
      .set(bearer(ownerA.accessToken))
      .send({ body: 'Written over REST.' })
      .expect(201);

    const event = await received;
    expect(event.message.body).toBe('Written over REST.');
    reader.close();
  });

  it('keeps presence in Redis, not in this process', async () => {
    const socket = await connect(ownerA.accessToken);
    const redis = new Redis(process.env.REDIS_URL as string);
    try {
      const keys = await redis.keys(`nexadesk:presence:user:*:${ownerA.user.id}`);
      expect(keys.length).toBeGreaterThan(0);
      const sockets = await redis.smembers(keys[0] as string);
      expect(sockets).toContain(socket.id);
    } finally {
      redis.disconnect();
    }
    socket.close();
  });

  it('does not store or rebroadcast a resend after a reconnect', async () => {
    const conversationId = await createConversation();
    const reader = await connect(member.accessToken);
    await emit(reader, 'conversation:join', { conversationId });

    const clientMessageId = `reconnect-${stamp}`;
    const first = await connect(ownerA.accessToken);
    await emit(first, 'conversation:join', { conversationId });
    const delivered = waitFor(reader, 'message:new', (payload) => payload.conversationId === conversationId);
    const firstAck = await emit(first, 'message:send', { conversationId, clientMessageId, body: 'Sent once' });
    expect(firstAck.duplicate).toBe(false);
    await delivered;
    first.close();

    // The same send again on a fresh connection: stored once, broadcast once.
    let broadcasts = 0;
    reader.on('message:new', () => {
      broadcasts += 1;
    });
    const second = await connect(ownerA.accessToken);
    await emit(second, 'conversation:join', { conversationId });
    const secondAck = await emit(second, 'message:send', { conversationId, clientMessageId, body: 'Sent once' });
    expect(secondAck.ok).toBe(true);
    expect(secondAck.duplicate).toBe(true);
    expect(secondAck.message.id).toBe(firstAck.message.id);

    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(broadcasts).toBe(0);

    const stored = await request(server())
      .get(`/api/v1/conversations/${conversationId}/messages`)
      .set(bearer(ownerA.accessToken))
      .expect(200);
    expect(stored.body.items).toHaveLength(1);

    second.close();
    reader.close();
  });

  it('refuses a join from another organization', async () => {
    const conversationId = await createConversation();
    const outsider = await connect(ownerB.accessToken);
    const ack = await emit(outsider, 'conversation:join', { conversationId });
    expect(ack.ok).toBe(false);
    expect(ack.code).toBe('CONVERSATION_NOT_FOUND');
    outsider.close();
  });

  it('carries typing and read receipts to the other member', async () => {
    const conversationId = await createConversation();
    const sender = await connect(ownerA.accessToken);
    const reader = await connect(member.accessToken);
    await emit(sender, 'conversation:join', { conversationId });
    await emit(reader, 'conversation:join', { conversationId });

    const typing = waitFor(reader, 'typing', (payload) => payload.conversationId === conversationId);
    await emit(sender, 'typing:start', { conversationId });
    expect((await typing).isTyping).toBe(true);

    const message = await emit(sender, 'message:send', { conversationId, body: 'Read me' });
    const readEvent = waitFor(sender, 'message:read', (payload) => payload.conversationId === conversationId);
    const readAck = await emit(reader, 'message:read', { conversationId, lastMessageId: message.message.id });
    expect(readAck.ok).toBe(true);
    const seen = await readEvent;
    expect(seen.userId).toBe(member.user.id);
    expect(seen.lastMessageId).toBe(message.message.id);

    sender.close();
    reader.close();
  });

  it('refuses a send from a member without the create permission', async () => {
    const conversationId = await createConversation();
    const viewerRole = await request(server())
      .post('/api/v1/roles')
      .set(bearer(ownerA.accessToken))
      .send({ name: `Read only ${stamp}`, permissionKeys: ['conversations.view'] })
      .expect(201);
    const viewerEmail = `rt-viewer-${stamp}@example.test`;
    await request(server())
      .post('/api/v1/invitations')
      .set(bearer(ownerA.accessToken))
      .send({ email: viewerEmail, roleId: viewerRole.body.id })
      .expect(201);
    await request(server())
      .post('/api/v1/invitations/accept')
      .send({ token: tokenFrom(viewerEmail, '/accept-invitation'), fullName: 'Read Only', password: memberPassword })
      .expect(201);
    const viewerLogin = await request(server())
      .post('/api/v1/auth/login')
      .send({ email: viewerEmail, password: memberPassword })
      .expect(200);
    const viewer = viewerLogin.body as Session;

    const socket = await connect(viewer.accessToken);
    await emit(socket, 'conversation:join', { conversationId });
    const ack = await emit(socket, 'message:send', { conversationId, body: 'Should be refused' });
    expect(ack.ok).toBe(false);
    expect(ack.code).toBe('FORBIDDEN');
    socket.close();
  });
});
