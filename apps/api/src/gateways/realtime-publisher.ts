import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';

/**
 * Lets a service that runs outside the gateway (a REST call, a job) push an event to one
 * member's sockets. The gateway registers the server once it is ready; before that, or in a
 * process with no sockets, publishing is a no-op instead of a crash.
 */
@Injectable()
export class RealtimePublisher {
  private server: Server | null = null;

  attach(server: Server): void {
    this.server = server;
  }

  toUser(userId: string, event: string, payload: unknown): void {
    this.server?.to(`user:${userId}`).emit(event, payload);
  }

  toConversation(conversationId: string, event: string, payload: unknown): void {
    this.server?.to(`conv:${conversationId}`).emit(event, payload);
  }

  toOrganization(organizationId: string, event: string, payload: unknown): void {
    this.server?.to(`org:${organizationId}`).emit(event, payload);
  }
}
