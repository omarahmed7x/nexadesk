import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';
import { TicketsService } from '../tickets/tickets.service';

export interface PortalTicketRow {
  id: string;
  ticketNumber: string;
  subject: string;
  status: string;
  createdAt: Date;
  lastActivityAt: Date;
  unread: boolean;
}

export interface PortalTicketDetail extends PortalTicketRow {
  description: string;
  messages: Array<{ id: string; authorType: string; body: string; createdAt: Date }>;
}

/**
 * The customer's side of the ticket table (D-10).
 *
 * Every query here is filtered by the customer on the session, and the database repeats that
 * filter through the restrictive policies, so a wrong id returns 404 instead of someone else's
 * ticket. Internal notes never leave this service: the message query asks for is_internal false.
 */
@Injectable()
export class PortalTicketsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tickets: TicketsService
  ) {}

  private customerOf(tenant: TenantContext): string {
    if (!tenant.customerId) {
      throw new ForbiddenException({ code: 'PORTAL_SCOPE_INVALID', message: 'This session is not a portal session' });
    }
    return tenant.customerId;
  }

  async list(tenant: TenantContext): Promise<PortalTicketRow[]> {
    const customerId = this.customerOf(tenant);
    const rows = await this.prisma.scoped.ticket.findMany({
      where: { customerId, deletedAt: null },
      orderBy: { lastActivityAt: 'desc' },
      take: 100
    });
    return rows.map((row) => ({
      id: row.id,
      ticketNumber: row.ticketNumber,
      subject: row.subject,
      status: row.status,
      createdAt: row.createdAt,
      lastActivityAt: row.lastActivityAt,
      unread: false
    }));
  }

  async get(tenant: TenantContext, ticketId: string): Promise<PortalTicketDetail> {
    const customerId = this.customerOf(tenant);
    const ticket = await this.prisma.scoped.ticket.findFirst({
      where: { id: ticketId, customerId, deletedAt: null }
    });
    if (!ticket) throw new NotFoundException({ code: 'TICKET_NOT_FOUND', message: 'Ticket not found' });

    const messages = await this.prisma.scoped.ticketMessage.findMany({
      where: { ticketId, isInternal: false, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      take: 500
    });

    return {
      id: ticket.id,
      ticketNumber: ticket.ticketNumber,
      subject: ticket.subject,
      status: ticket.status,
      description: ticket.description,
      createdAt: ticket.createdAt,
      lastActivityAt: ticket.lastActivityAt,
      unread: false,
      messages: messages.map((message) => ({
        id: message.id,
        authorType: message.authorType,
        body: message.body,
        createdAt: message.createdAt
      }))
    };
  }

  async create(tenant: TenantContext, input: { subject: string; description: string }): Promise<PortalTicketRow> {
    const customerId = this.customerOf(tenant);
    const created = await this.tickets.create(tenant, {
      subject: input.subject,
      description: input.description,
      customerId
    });
    return {
      id: created.id,
      ticketNumber: created.ticketNumber,
      subject: created.subject,
      status: created.status,
      createdAt: created.createdAt,
      lastActivityAt: created.lastActivityAt,
      unread: false
    };
  }

  async reply(tenant: TenantContext, ticketId: string, body: string): Promise<{ id: string; createdAt: Date }> {
    const customerId = this.customerOf(tenant);
    const ticket = await this.prisma.scoped.ticket.findFirst({ where: { id: ticketId, customerId, deletedAt: null } });
    if (!ticket) throw new NotFoundException({ code: 'TICKET_NOT_FOUND', message: 'Ticket not found' });
    if (ticket.status === 'closed') {
      throw new ConflictException({
        code: 'TICKET_CLOSED',
        message: 'This ticket is closed. Open a new one and we will pick it up from there'
      });
    }
    if (!body.trim()) throw new BadRequestException({ code: 'MESSAGE_EMPTY', message: 'Write a message first' });

    const message = await this.prisma.withTenantTransaction(tenant, async (tx) => {
      const row = await tx.ticketMessage.create({
        data: {
          organizationId: tenant.organizationId,
          ticketId,
          authorType: 'customer',
          messageType: 'reply',
          body: body.trim(),
          isInternal: false
        }
      });
      await tx.ticket.update({
        where: { id: ticketId },
        data: { lastActivityAt: new Date(), ...(ticket.status === 'resolved' ? { status: 'reopened' } : {}) }
      });
      return row;
    });

    return { id: message.id, createdAt: message.createdAt };
  }
}
