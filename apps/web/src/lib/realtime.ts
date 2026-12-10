import { io, type Socket } from 'socket.io-client';

export type RealtimeStatus = 'connecting' | 'online' | 'offline';

export interface RealtimeHandlers {
  onStatus: (status: RealtimeStatus) => void;
  onMessage: (payload: { conversationId: string; message: { id: string } }) => void;
  onTyping: (payload: { conversationId: string; userId: string; userName?: string | null; isTyping: boolean }) => void;
  onRead: (payload: { conversationId: string; userId: string; lastMessageId: string | null }) => void;
  onConversationUpdated: (payload: { conversationId: string }) => void;
  /** Fired when the server has authenticated the socket and it is safe to join rooms. */
  onReady?: () => void;
  /** An in-app notification was stored for this member. */
  onNotification?: (payload: { id: string }) => void;
}

/**
 * One live connection for the signed-in member. The handshake carries the session cookie,
 * so the token never has to exist in JavaScript; the gateway authenticates the socket with
 * the same rule it uses for a request.
 */
interface SharedConnection {
  socket: Socket;
  handlers: Set<RealtimeHandlers>;
}

let shared: SharedConnection | null = null;

/**
 * The page shares one socket between the bell and whatever screen is open, so a single tab
 * counts as one connection for presence and rooms. The last release closes it.
 */
export function acquireRealtime(handlers: RealtimeHandlers): { socket: Socket; release: () => void } {
  if (!shared) {
    const socket = io('/realtime', {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000
    });
    const fanout: SharedConnection = { socket, handlers: new Set() };
    const each = (fn: (handler: RealtimeHandlers) => void) => () => fanout.handlers.forEach(fn);

    socket.on('connect', each((h) => h.onStatus('online')));
    socket.on('disconnect', each((h) => h.onStatus('offline')));
    socket.on('connect_error', each((h) => h.onStatus('offline')));
    socket.on('realtime:error', each((h) => h.onStatus('offline')));
    socket.on('realtime:ready', each((h) => { h.onStatus('online'); h.onReady?.(); }));
    socket.on('message:new', (payload) => fanout.handlers.forEach((h) => h.onMessage(payload)));
    socket.on('typing', (payload) => fanout.handlers.forEach((h) => h.onTyping(payload)));
    socket.on('message:read', (payload) => fanout.handlers.forEach((h) => h.onRead(payload)));
    socket.on('conversation:updated', (payload) => fanout.handlers.forEach((h) => h.onConversationUpdated(payload)));
    socket.on('notification:new', (payload) => fanout.handlers.forEach((h) => h.onNotification?.(payload)));
    shared = fanout;
  }

  const connection = shared;
  connection.handlers.add(handlers);
  handlers.onStatus(connection.socket.connected ? 'online' : 'connecting');

  return {
    socket: connection.socket,
    release: () => {
      connection.handlers.delete(handlers);
      if (connection.handlers.size === 0) {
        connection.socket.removeAllListeners();
        connection.socket.close();
        if (shared === connection) shared = null;
      }
    }
  };
}

export function openRealtime(handlers: RealtimeHandlers): { socket: Socket; close: () => void } {
  const socket = io('/realtime', {
    withCredentials: true,
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000
  });

  handlers.onStatus(socket.connected ? 'online' : 'connecting');

  socket.on('connect', () => handlers.onStatus('online'));
  socket.on('disconnect', () => handlers.onStatus('offline'));
  socket.on('connect_error', () => handlers.onStatus('offline'));
  socket.on('realtime:ready', () => {
    handlers.onStatus('online');
    handlers.onReady?.();
  });
  socket.on('realtime:error', () => handlers.onStatus('offline'));
  socket.on('message:new', handlers.onMessage);
  socket.on('typing', (payload: unknown) => {
    (window as unknown as { __typingEvents?: number }).__typingEvents =
      ((window as unknown as { __typingEvents?: number }).__typingEvents ?? 0) + 1;
    (window as unknown as { __lastTyping?: unknown }).__lastTyping = payload;
    handlers.onTyping(payload as Parameters<typeof handlers.onTyping>[0]);
  });
  socket.on('message:read', handlers.onRead);
  socket.on('conversation:updated', handlers.onConversationUpdated);

  return {
    socket,
    close: () => {
      socket.removeAllListeners();
      socket.close();
    }
  };
}
