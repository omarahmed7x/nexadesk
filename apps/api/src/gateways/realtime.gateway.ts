import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { runWithTenant, type TenantContext } from '../database/tenant-context';
import { AccessContextService } from '../modules/auth/access-context.service';
import { ACCESS_COOKIE } from '../modules/auth/guards/jwt-auth.guard';
import { ConversationsService } from '../modules/conversations/conversations.service';
import { RealtimePublisher } from './realtime-publisher';

interface SocketData {
  tenant?: TenantContext;
}

const conversationRoom = (conversationId: string): string => `conv:${conversationId}`;
const organizationRoom = (organizationId: string): string => `org:${organizationId}`;
const userRoom = (userId: string): string => `user:${userId}`;

function cookieValue(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

/**
 * The realtime contract from docs/07-api.md §4. A socket is authenticated with the same
 * access token a request uses, and every handler runs inside that socket's tenant context,
 * so a query made on behalf of a socket is scoped exactly like a query made for a request.
 */
@WebSocketGateway({
  namespace: '/realtime',
  cors: { origin: true, credentials: true }
})
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(RealtimeGateway.name);
  /** How many sockets each user has open, per organization. */
  private readonly presence = new Map<string, Map<string, number>>();

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly access: AccessContextService,
    private readonly conversations: ConversationsService,
    private readonly publisher: RealtimePublisher
  ) {}

  /** Hand the socket server to the publisher so services can push to a member's sockets. */
  afterInit(server: Server): void {
    this.publisher.attach(server);
  }

  async handleConnection(socket: Socket): Promise<void> {
    const auth = socket.handshake.auth as { token?: string } | undefined;
    const token =
      auth?.token ??
      cookieValue(socket.handshake.headers.cookie, ACCESS_COOKIE) ??
      (typeof socket.handshake.headers.authorization === 'string' &&
      socket.handshake.headers.authorization.toLowerCase().startsWith('bearer ')
        ? socket.handshake.headers.authorization.slice(7).trim()
        : undefined);

    if (!token) {
      socket.emit('realtime:error', { code: 'AUTH_REQUIRED', message: 'Sign in to open a live connection' });
      socket.disconnect(true);
      return;
    }

    try {
      const tenant = await this.access.resolve(token);
      (socket.data as SocketData).tenant = tenant;
      await socket.join(userRoom(tenant.userId));
      await socket.join(organizationRoom(tenant.organizationId));
      const online = this.markOnline(tenant.organizationId, tenant.userId);
      this.server.to(organizationRoom(tenant.organizationId)).emit('presence', {
        userId: tenant.userId,
        status: 'online',
        connections: online
      });
      socket.emit('realtime:ready', { userId: tenant.userId, organizationId: tenant.organizationId });
    } catch (caught) {
      const code = (caught as { response?: { code?: string } }).response?.code ?? 'INVALID_TOKEN';
      socket.emit('realtime:error', { code, message: 'This connection was refused' });
      socket.disconnect(true);
    }
  }

  handleDisconnect(socket: Socket): void {
    const tenant = (socket.data as SocketData).tenant;
    if (!tenant) return;
    const remaining = this.markOffline(tenant.organizationId, tenant.userId);
    this.server.to(organizationRoom(tenant.organizationId)).emit('presence', {
      userId: tenant.userId,
      status: remaining > 0 ? 'online' : 'offline',
      connections: remaining
    });
  }

  @SubscribeMessage('conversation:join')
  async join(@ConnectedSocket() socket: Socket, @MessageBody() body: { conversationId?: string }) {
    return this.withTenant(socket, async (tenant) => {
      if (!body?.conversationId) return { ok: false, code: 'CONVERSATION_REQUIRED' };
      try {
        // Reading the thread under the socket's tenant is the membership check: a
        // conversation from another organization simply does not exist here.
        const conversation = await this.conversations.get(tenant, body.conversationId);
        await socket.join(conversationRoom(conversation.id));
        const last = await this.conversations.messages(tenant, conversation.id, { limit: 1 });
        return { ok: true, conversationId: conversation.id, lastEventId: last.items.at(-1)?.id ?? null };
      } catch {
        return { ok: false, code: 'CONVERSATION_NOT_FOUND' };
      }
    });
  }

  @SubscribeMessage('conversation:leave')
  async leave(@ConnectedSocket() socket: Socket, @MessageBody() body: { conversationId?: string }) {
    return this.withTenant(socket, async () => {
      if (!body?.conversationId) return { ok: false, code: 'CONVERSATION_REQUIRED' };
      await socket.leave(conversationRoom(body.conversationId));
      return { ok: true };
    });
  }

  @SubscribeMessage('message:send')
  async send(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: { conversationId?: string; clientMessageId?: string; body?: string }
  ) {
    return this.withTenant(socket, async (tenant) => {
      if (!body?.conversationId || !body.body?.trim()) return { ok: false, code: 'MESSAGE_REQUIRED' };
      if (!tenant.permissions.has('conversations.create')) return { ok: false, code: 'FORBIDDEN' };
      try {
        const result = await this.conversations.send(tenant, body.conversationId, {
          body: body.body,
          clientMessageId: body.clientMessageId ?? null
        });
        if (!result.duplicate) {
          // A retry with the same clientMessageId stores nothing new and broadcasts
          // nothing, which is what keeps a reconnect from showing the message twice.
          this.server.to(conversationRoom(body.conversationId)).emit('message:new', {
            conversationId: body.conversationId,
            eventId: result.message.id,
            message: result.message
          });
          this.server.to(organizationRoom(tenant.organizationId)).emit('conversation:updated', {
            conversationId: body.conversationId,
            lastMessageAt: result.message.createdAt,
            preview: result.message.body.slice(0, 120)
          });
        }
        return { ok: true, message: result.message, duplicate: result.duplicate };
      } catch (caught) {
        const code = (caught as { response?: { code?: string } }).response?.code ?? 'MESSAGE_FAILED';
        return { ok: false, code };
      }
    });
  }

  @SubscribeMessage('message:read')
  async read(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: { conversationId?: string; lastMessageId?: string | null }
  ) {
    return this.withTenant(socket, async (tenant) => {
      if (!body?.conversationId) return { ok: false, code: 'CONVERSATION_REQUIRED' };
      try {
        await this.conversations.markRead(tenant, body.conversationId, body.lastMessageId ?? null);
        socket.to(conversationRoom(body.conversationId)).emit('message:read', {
          conversationId: body.conversationId,
          userId: tenant.userId,
          lastMessageId: body.lastMessageId ?? null
        });
        return { ok: true };
      } catch {
        return { ok: false, code: 'CONVERSATION_NOT_FOUND' };
      }
    });
  }

  @SubscribeMessage('typing:start')
  async typingStart(@ConnectedSocket() socket: Socket, @MessageBody() body: { conversationId?: string }) {
    return this.typing(socket, body, true);
  }

  @SubscribeMessage('typing:stop')
  async typingStop(@ConnectedSocket() socket: Socket, @MessageBody() body: { conversationId?: string }) {
    return this.typing(socket, body, false);
  }

  @SubscribeMessage('presence:ping')
  async ping(@ConnectedSocket() socket: Socket) {
    return this.withTenant(socket, async (tenant) => ({
      ok: true,
      online: [...(this.presence.get(tenant.organizationId)?.keys() ?? [])]
    }));
  }

  private async typing(socket: Socket, body: { conversationId?: string }, isTyping: boolean) {
    return this.withTenant(socket, async (tenant) => {
      if (!body?.conversationId) return { ok: false, code: 'CONVERSATION_REQUIRED' };
      socket.to(conversationRoom(body.conversationId)).emit('typing', {
        conversationId: body.conversationId,
        userId: tenant.userId,
        userName: await this.conversations.memberName(tenant.membershipId),
        isTyping
      });
      return { ok: true };
    });
  }

  /** Runs a handler inside the socket's tenant context, the same way a request runs. */
  private async withTenant<T>(socket: Socket, handler: (tenant: TenantContext) => Promise<T>): Promise<T | { ok: false; code: string }> {
    const tenant = (socket.data as SocketData).tenant;
    if (!tenant) return { ok: false, code: 'AUTH_REQUIRED' };
    try {
      return await runWithTenant(tenant, () => handler(tenant));
    } catch (caught) {
      this.logger.warn(`realtime handler failed: ${(caught as Error).message}`);
      const code = (caught as { response?: { code?: string } }).response?.code ?? 'REALTIME_ERROR';
      return { ok: false, code };
    }
  }

  private markOnline(organizationId: string, userId: string): number {
    const organization = this.presence.get(organizationId) ?? new Map<string, number>();
    const next = (organization.get(userId) ?? 0) + 1;
    organization.set(userId, next);
    this.presence.set(organizationId, organization);
    return next;
  }

  private markOffline(organizationId: string, userId: string): number {
    const organization = this.presence.get(organizationId);
    if (!organization) return 0;
    const next = (organization.get(userId) ?? 1) - 1;
    if (next <= 0) organization.delete(userId);
    else organization.set(userId, next);
    if (organization.size === 0) this.presence.delete(organizationId);
    return Math.max(0, next);
  }
}
