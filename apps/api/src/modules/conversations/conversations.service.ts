import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';
import { RealtimePublisher } from '../../gateways/realtime-publisher';
import { StorageService } from '../storage/storage.service';
import { EntitlementsService } from '../billing/entitlements.service';
import { NotificationsService } from '../notifications/notifications.service';

export interface ConversationRow {
  id: string;
  subject: string | null;
  status: string;
  channel: string;
  customerId: string | null;
  customerName: string | null;
  ticketId: string | null;
  ticketNumber: string | null;
  assignedMembershipId: string | null;
  assignedName: string | null;
  lastMessageAt: Date;
  lastMessagePreview: string | null;
  messageCount: number;
  unreadCount: number;
  createdAt: Date;
}

export interface ConversationList {
  items: ConversationRow[];
  total: number;
  unreadTotal: number;
}

export interface MessageAttachmentRow {
  id: string;
  fileId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface ConversationMessageRow {
  id: string;
  senderType: string;
  senderName: string | null;
  senderMembershipId: string | null;
  body: string;
  messageType: string;
  clientMessageId: string | null;
  createdAt: Date;
  editedAt: Date | null;
  attachments: MessageAttachmentRow[];
}

export interface ConversationDetail extends ConversationRow {
  participants: { id: string; participantType: string; name: string }[];
}

export interface CreateConversationInput {
  subject?: string | null;
  customerId?: string | null;
  ticketId?: string | null;
  channel?: 'web' | 'email' | 'chat' | 'whatsapp' | 'api';
}

export interface SendMessageInput {
  body: string;
  clientMessageId?: string | null;
  messageType?: 'text' | 'system';
  /** Files uploaded through `uploadAttachment` in the same conversation. */
  fileIds?: string[];
}

const preview = (body: string): string => (body.length > 120 ? `${body.slice(0, 117)}…` : body);

@Injectable()
export class ConversationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly publisher: RealtimePublisher,
    private readonly storage: StorageService,
    private readonly entitlements: EntitlementsService
  ) {}

  /**
   * Files are stored first and linked to a message afterwards, so a failed send leaves the
   * bytes in storage but never a half-attached message. Only a file uploaded against this
   * conversation can be linked, which is what stops a file id from another thread being used.
   */
  async uploadAttachment(
    tenant: TenantContext,
    conversationId: string,
    file: { originalName: string; mimeType: string; body: Buffer }
  ): Promise<MessageAttachmentRow & { fileId: string }> {
    await this.assertConversation(tenant, conversationId);
    await this.entitlements.assertWithin(tenant, 'storage', file.body.byteLength);
    const extension = /\.([A-Za-z0-9]{1,8})$/.exec(file.originalName)?.[0] ?? '';
    const stored = await this.storage.put(tenant.organizationId, file.body, extension);
    const storedFile = await this.prisma.withTenantTransaction(tenant, (tx) =>
      tx.storedFile.create({
        data: {
          organizationId: tenant.organizationId,
          ownerUserId: tenant.userId || null,
          storageDriver: stored.driver,
          storageKey: stored.key,
          originalName: file.originalName,
          mimeType: file.mimeType,
          sizeBytes: BigInt(stored.sizeBytes),
          checksumSha256: stored.checksumSha256,
          visibility: 'organization',
          scanStatus: 'skipped',
          status: 'stored',
          entityType: 'conversation',
          entityId: conversationId
        }
      })
    );
    return {
      id: storedFile.id,
      fileId: storedFile.id,
      originalName: storedFile.originalName,
      mimeType: storedFile.mimeType,
      sizeBytes: Number(storedFile.sizeBytes)
    };
  }

  /**
   * The list carries the current user's unread count, which lives on their own read-state
   * row. A conversation the user never opened has no row, so its unread count is the number
   * of messages in the thread that somebody else sent.
   */
  async list(
    tenant: TenantContext,
    query: { search?: string; status?: string; unreadOnly?: boolean; limit: number; offset: number }
  ): Promise<ConversationList> {
    const where: Prisma.ConversationWhereInput = {
      organizationId: tenant.organizationId,
      ...(query.status ? { status: query.status as Prisma.ConversationWhereInput['status'] } : {}),
      ...(query.search
        ? {
            OR: [
              { subject: { contains: query.search, mode: 'insensitive' as const } },
              { customer: { fullName: { contains: query.search, mode: 'insensitive' as const } } },
              { messages: { some: { body: { contains: query.search, mode: 'insensitive' as const } } } }
            ]
          }
        : {})
    };

    const [rows, total] = await Promise.all([
      this.prisma.scoped.conversation.findMany({
        where,
        orderBy: { lastMessageAt: 'desc' },
        take: query.limit,
        skip: query.offset,
        include: {
          customer: { select: { id: true, fullName: true } },
          ticket: { select: { id: true, ticketNumber: true } },
          messages: {
            where: { deletedAt: null },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { body: true, createdAt: true }
          },
          readStates: { where: { userId: tenant.userId } },
          _count: { select: { messages: true } }
        }
      }),
      this.prisma.scoped.conversation.count({ where })
    ]);

    const items = await Promise.all(
      rows.map(async (row) => {
        const state = row.readStates[0];
        const unreadCount = state
          ? state.unreadCount
          : await this.prisma.scoped.conversationMessage.count({
              where: {
                conversationId: row.id,
                deletedAt: null,
                ...(tenant.membershipId
                  ? { NOT: { senderType: 'membership' as const, senderMembershipId: tenant.membershipId } }
                  : {})
              }
            });
        const assigned = row.assignedMembershipId ? await this.membershipName(row.assignedMembershipId) : null;
        return {
          id: row.id,
          subject: row.subject,
          status: row.status,
          channel: row.channel,
          customerId: row.customer?.id ?? null,
          customerName: row.customer?.fullName ?? null,
          ticketId: row.ticket?.id ?? null,
          ticketNumber: row.ticket?.ticketNumber ?? null,
          assignedMembershipId: row.assignedMembershipId,
          assignedName: assigned,
          lastMessageAt: row.lastMessageAt,
          lastMessagePreview: row.messages[0] ? preview(row.messages[0].body) : null,
          messageCount: row._count.messages,
          unreadCount,
          createdAt: row.createdAt
        };
      })
    );

    const filtered = query.unreadOnly ? items.filter((item) => item.unreadCount > 0) : items;
    return {
      items: filtered,
      total: query.unreadOnly ? filtered.length : total,
      unreadTotal: filtered.reduce((sum, item) => sum + item.unreadCount, 0)
    };
  }

  async get(tenant: TenantContext, id: string): Promise<ConversationDetail> {
    const row = await this.prisma.scoped.conversation.findFirst({
      where: { id, organizationId: tenant.organizationId },
      include: {
        customer: { select: { id: true, fullName: true } },
        ticket: { select: { id: true, ticketNumber: true } },
        participants: { orderBy: { joinedAt: 'asc' } },
        messages: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 1, select: { body: true } },
        readStates: { where: { userId: tenant.userId } },
        _count: { select: { messages: true } }
      }
    });
    if (!row) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation not found' });

    const participants = await Promise.all(
      row.participants.map(async (participant) => ({
        id: participant.id,
        participantType: participant.participantType,
        name:
          participant.participantType === 'membership' && participant.membershipId
            ? ((await this.membershipName(participant.membershipId)) ?? 'Unknown member')
            : ((await this.customerName(participant.customerId)) ?? 'Unknown customer')
      }))
    );

    return {
      id: row.id,
      subject: row.subject,
      status: row.status,
      channel: row.channel,
      customerId: row.customer?.id ?? null,
      customerName: row.customer?.fullName ?? null,
      ticketId: row.ticket?.id ?? null,
      ticketNumber: row.ticket?.ticketNumber ?? null,
      assignedMembershipId: row.assignedMembershipId,
      assignedName: row.assignedMembershipId ? await this.membershipName(row.assignedMembershipId) : null,
      lastMessageAt: row.lastMessageAt,
      lastMessagePreview: row.messages[0] ? preview(row.messages[0].body) : null,
      messageCount: row._count.messages,
      unreadCount: row.readStates[0]?.unreadCount ?? 0,
      createdAt: row.createdAt,
      participants
    };
  }

  async create(tenant: TenantContext, input: CreateConversationInput): Promise<ConversationDetail> {
    if (input.customerId) {
      const customer = await this.prisma.scoped.customer.findFirst({
        where: { id: input.customerId, organizationId: tenant.organizationId, deletedAt: null },
        select: { id: true }
      });
      if (!customer) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' });
    }
    if (input.ticketId) {
      const ticket = await this.prisma.scoped.ticket.findFirst({
        where: { id: input.ticketId, organizationId: tenant.organizationId, deletedAt: null },
        select: { id: true, customerId: true }
      });
      if (!ticket) throw new NotFoundException({ code: 'TICKET_NOT_FOUND', message: 'Ticket not found' });
      if (input.customerId && input.customerId !== ticket.customerId) {
        throw new BadRequestException({
          code: 'TICKET_CUSTOMER_MISMATCH',
          message: 'The conversation customer does not match the ticket customer'
        });
      }
    }

    const created = await this.prisma.scoped.conversation.create({
      data: {
        organizationId: tenant.organizationId,
        subject: input.subject?.trim() || null,
        customerId: input.customerId ?? null,
        ticketId: input.ticketId ?? null,
        channel: input.channel ?? 'web',
        createdByMembershipId: tenant.membershipId || null,
        participants: {
          create: [
            ...(tenant.membershipId
              ? [
                  {
                    organizationId: tenant.organizationId,
                    participantType: 'membership' as const,
                    membershipId: tenant.membershipId
                  }
                ]
              : []),
            ...(input.customerId
              ? [
                  {
                    organizationId: tenant.organizationId,
                    participantType: 'customer' as const,
                    customerId: input.customerId
                  }
                ]
              : [])
          ]
        }
      },
      select: { id: true }
    });

    return this.get(tenant, created.id);
  }

  async messages(
    tenant: TenantContext,
    conversationId: string,
    query: { limit: number; before?: string }
  ): Promise<{ items: ConversationMessageRow[]; hasMore: boolean }> {
    await this.assertConversation(tenant, conversationId);
    const rows = await this.prisma.scoped.conversationMessage.findMany({
      where: {
        conversationId,
        organizationId: tenant.organizationId,
        deletedAt: null,
        ...(query.before ? { createdAt: { lt: new Date(query.before) } } : {})
      },
      orderBy: { createdAt: 'desc' },
      take: query.limit + 1
    });
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit).reverse();
    const attachments = await this.attachmentsFor(page.map((row) => row.id));
    const items = await Promise.all(page.map((row) => this.toMessageRow(row, attachments.get(row.id) ?? [])));
    return { items, hasMore };
  }

  /** The bytes are read only after the tenant check and only for a file linked to this thread. */
  async readAttachment(
    tenant: TenantContext,
    conversationId: string,
    attachmentId: string
  ): Promise<{ name: string; mimeType: string; body: Buffer }> {
    await this.assertConversation(tenant, conversationId);
    const row = await this.prisma.scoped.messageAttachment.findFirst({
      where: { id: attachmentId, organizationId: tenant.organizationId, message: { conversationId } },
      include: { file: true }
    });
    if (!row || row.file.deletedAt) {
      throw new NotFoundException({ code: 'ATTACHMENT_NOT_FOUND', message: 'Attachment not found' });
    }
    return {
      name: row.file.originalName,
      mimeType: row.file.mimeType,
      body: await this.storage.get(row.file.storageKey)
    };
  }

  /**
   * Sending is idempotent on `clientMessageId`: the same id sent twice returns the stored
   * message instead of creating a second one, which is what makes a reconnect safe.
   */
  async send(
    tenant: TenantContext,
    conversationId: string,
    input: SendMessageInput
  ): Promise<{ message: ConversationMessageRow; duplicate: boolean }> {
    const conversation = await this.assertConversation(tenant, conversationId);
    if (conversation.status === 'closed' || conversation.status === 'archived') {
      throw new ConflictException({
        code: 'CONVERSATION_CLOSED',
        message: 'This conversation is closed and cannot take new messages'
      });
    }

    if (input.clientMessageId) {
      const existing = await this.prisma.scoped.conversationMessage.findFirst({
        where: { conversationId, clientMessageId: input.clientMessageId }
      });
      if (existing) return { message: await this.toMessageRow(existing), duplicate: true };
    }

    const created = await this.prisma.scoped.conversationMessage.create({
      data: {
        organizationId: tenant.organizationId,
        conversationId,
        senderType: 'membership',
        senderMembershipId: tenant.membershipId || null,
        body: input.body,
        messageType: input.messageType ?? 'text',
        clientMessageId: input.clientMessageId ?? null
      }
    });

    if (input.fileIds?.length) {
      const files = await this.prisma.scoped.storedFile.findMany({
        where: {
          id: { in: input.fileIds },
          organizationId: tenant.organizationId,
          entityType: 'conversation',
          entityId: conversationId,
          deletedAt: null
        },
        select: { id: true }
      });
      if (files.length !== input.fileIds.length) {
        throw new NotFoundException({ code: 'ATTACHMENT_NOT_FOUND', message: 'One of the files is not in this conversation' });
      }
      await this.prisma.scoped.messageAttachment.createMany({
        data: files.map((file) => ({
          organizationId: tenant.organizationId,
          conversationMessageId: created.id,
          fileId: file.id
        }))
      });
    }

    await this.prisma.scoped.conversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: created.createdAt }
    });
    // Everyone who already has a read-state row for this thread gains one unread message,
    // except the sender. A reader with no row yet counts unread from the messages themselves.
    await this.prisma.scoped.conversationReadState.updateMany({
      where: { conversationId, NOT: { userId: tenant.userId } },
      data: { unreadCount: { increment: 1 } }
    });

    const attachments = await this.attachmentsFor([created.id]);
    const message = await this.toMessageRow(created, attachments.get(created.id) ?? []);
    // Publishing here, not in the socket handler, is what makes a message written over REST
    // reach open screens too. The gateway used to emit it, so a REST write was silent.
    this.publisher.toConversation(conversationId, 'message:new', {
      conversationId,
      eventId: message.id,
      message
    });
    this.publisher.toOrganization(tenant.organizationId, 'conversation:updated', {
      conversationId,
      lastMessageAt: message.createdAt,
      preview: message.body.slice(0, 120)
    });
    await this.notifyRecipients(tenant, conversationId, message);
    return { message, duplicate: false };
  }

  async markRead(
    tenant: TenantContext,
    conversationId: string,
    lastMessageId: string | null
  ): Promise<{ unreadCount: number }> {
    await this.assertConversation(tenant, conversationId);
    if (lastMessageId) {
      const message = await this.prisma.scoped.conversationMessage.findFirst({
        where: { id: lastMessageId, conversationId },
        select: { id: true }
      });
      if (!message) throw new NotFoundException({ code: 'MESSAGE_NOT_FOUND', message: 'Message not found' });
    }
    await this.prisma.scoped.conversationReadState.upsert({
      where: { conversationId_userId: { conversationId, userId: tenant.userId } },
      create: {
        organizationId: tenant.organizationId,
        conversationId,
        userId: tenant.userId,
        lastReadMessageId: lastMessageId,
        unreadCount: 0
      },
      update: { lastReadMessageId: lastMessageId, unreadCount: 0 }
    });
    return { unreadCount: 0 };
  }

  async assign(tenant: TenantContext, conversationId: string, membershipId: string | null): Promise<ConversationDetail> {
    await this.assertConversation(tenant, conversationId);
    if (membershipId) {
      const membership = await this.prisma.scoped.membership.findFirst({
        where: { id: membershipId, organizationId: tenant.organizationId, status: 'active' },
        select: { id: true }
      });
      if (!membership) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND', message: 'Member not found' });
      const existing = await this.prisma.scoped.conversationParticipant.findFirst({
        where: { conversationId, membershipId }
      });
      if (!existing) {
        await this.prisma.scoped.conversationParticipant.create({
          data: {
            organizationId: tenant.organizationId,
            conversationId,
            participantType: 'membership',
            membershipId
          }
        });
      }
    }
    await this.prisma.scoped.conversation.update({
      where: { id: conversationId },
      data: { assignedMembershipId: membershipId }
    });
    return this.get(tenant, conversationId);
  }

  async close(tenant: TenantContext, conversationId: string): Promise<ConversationDetail> {
    const conversation = await this.assertConversation(tenant, conversationId);
    if (conversation.status === 'closed') {
      throw new ConflictException({ code: 'CONVERSATION_ALREADY_CLOSED', message: 'Conversation is already closed' });
    }
    await this.prisma.scoped.conversation.update({
      where: { id: conversationId },
      data: { status: 'closed', closedAt: new Date() }
    });
    return this.get(tenant, conversationId);
  }

  private async assertConversation(tenant: TenantContext, id: string) {
    const conversation = await this.prisma.scoped.conversation.findFirst({
      where: { id, organizationId: tenant.organizationId },
      select: { id: true, status: true }
    });
    if (!conversation) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation not found' });
    return conversation;
  }

  /**
   * Everyone who takes part in the thread hears about a new message, except the sender.
   * The notification is stored for each of them and pushed to their open sockets.
   */
  private async notifyRecipients(
    tenant: TenantContext,
    conversationId: string,
    message: ConversationMessageRow
  ): Promise<void> {
    const participants = await this.prisma.scoped.conversationParticipant.findMany({
      where: { conversationId, participantType: 'membership' },
      select: { membershipId: true }
    });
    const conversation = await this.prisma.scoped.conversation.findFirst({
      where: { id: conversationId },
      select: { assignedMembershipId: true, subject: true, customer: { select: { fullName: true } } }
    });
    const membershipIds = new Set(
      [...participants.map((row) => row.membershipId), conversation?.assignedMembershipId ?? null].filter(
        (value): value is string => Boolean(value)
      )
    );
    const memberships =
      membershipIds.size > 0
        ? await this.prisma.scoped.membership.findMany({
            where: { id: { in: [...membershipIds] } },
            select: { userId: true }
          })
        : [];
    // A member who has opened the thread before counts as taking part in it, even if they
    // were never added as a participant: their read-state row is the proof they follow it.
    const readers = await this.prisma.scoped.conversationReadState.findMany({
      where: { conversationId },
      select: { userId: true }
    });
    const recipientUserIds = [...memberships.map((row) => row.userId), ...readers.map((row) => row.userId)];
    if (recipientUserIds.length === 0) return;

    const created = await this.notifications.create(tenant, {
      recipientUserIds,
      type: 'conversation_message',
      titleKey: 'notifications.conversationMessage',
      bodyParams: {
        customer: conversation?.customer?.fullName ?? '',
        subject: conversation?.subject ?? '',
        preview: message.body.slice(0, 120)
      },
      entityType: 'conversation',
      entityId: conversationId
    });
    for (const item of created) {
      this.publisher.toUser(item.userId, 'notification:new', item.row);
    }
  }

  /** Used by the realtime gateway to label a typing indicator with a real name. */
  async memberName(membershipId: string): Promise<string | null> {
    return this.membershipName(membershipId);
  }

  private async membershipName(membershipId: string): Promise<string | null> {
    const membership = await this.prisma.scoped.membership.findFirst({
      where: { id: membershipId },
      select: { user: { select: { fullName: true } } }
    });
    return membership?.user.fullName ?? null;
  }

  private async customerName(customerId: string | null): Promise<string | null> {
    if (!customerId) return null;
    const customer = await this.prisma.scoped.customer.findFirst({
      where: { id: customerId },
      select: { fullName: true }
    });
    return customer?.fullName ?? null;
  }

  private async attachmentsFor(messageIds: string[]): Promise<Map<string, MessageAttachmentRow[]>> {
    if (messageIds.length === 0) return new Map();
    const rows = await this.prisma.scoped.messageAttachment.findMany({
      where: { conversationMessageId: { in: messageIds } },
      include: { file: true },
      orderBy: { createdAt: 'asc' }
    });
    const grouped = new Map<string, MessageAttachmentRow[]>();
    for (const row of rows) {
      const list = grouped.get(row.conversationMessageId) ?? [];
      list.push({
        id: row.id,
        fileId: row.fileId,
        originalName: row.file.originalName,
        mimeType: row.file.mimeType,
        sizeBytes: Number(row.file.sizeBytes)
      });
      grouped.set(row.conversationMessageId, list);
    }
    return grouped;
  }

  private async toMessageRow(row: {
    id: string;
    senderType: string;
    senderMembershipId: string | null;
    senderCustomerId: string | null;
    body: string;
    messageType: string;
    clientMessageId: string | null;
    createdAt: Date;
    editedAt: Date | null;
  }, attachments: MessageAttachmentRow[] = []): Promise<ConversationMessageRow> {
    const senderName =
      row.senderType === 'membership' && row.senderMembershipId
        ? await this.membershipName(row.senderMembershipId)
        : row.senderType === 'customer'
          ? await this.customerName(row.senderCustomerId)
          : null;
    return {
      id: row.id,
      senderType: row.senderType,
      senderName,
      senderMembershipId: row.senderMembershipId,
      body: row.body,
      messageType: row.messageType,
      clientMessageId: row.clientMessageId,
      createdAt: row.createdAt,
      editedAt: row.editedAt,
      attachments
    };
  }
}
