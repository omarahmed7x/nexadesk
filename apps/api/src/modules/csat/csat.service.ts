import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';
import { MailService } from '../mail/mail.service';
import { SettingsService } from '../settings/settings.service';

/** The rating request lives 30 days, and the token in the link is stored only as a hash. */
const REQUEST_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface CsatRow {
  ticketId: string;
  rating: number | null;
  comment: string | null;
  submittedAt: Date | null;
  requestSentAt: Date | null;
  canRate: boolean;
  /** False when the organization turned the feature off: the portal shows no rating box. */
  enabled: boolean;
}

export interface CsatSummary {
  responses: number;
  average: number | null;
  /** The share of answers at 4 or 5, which is the number a support lead reports. */
  satisfactionPercent: number | null;
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/**
 * Customer satisfaction (docs/06 §6).
 *
 * The request goes out when a ticket is *resolved*, not closed, once per ticket: the row is
 * created then, carrying a hashed token and no rating, and `unique(ticket_id)` is what stops a
 * reopened-then-resolved ticket from asking twice. The customer answers from the portal, where
 * the session already says which customer they are, so a ticket that is not theirs is a 404 and
 * not a hint that it exists.
 */
@Injectable()
export class CsatService {
  private readonly logger = new Logger(CsatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    private readonly settings: SettingsService
  ) {}

  /**
   * Opens the request for a resolved ticket and mails the link. A second call for the same ticket
   * is a no-op by design, so the caller can run it on every resolve without asking first.
   */
  async requestFor(tenant: TenantContext, ticketId: string): Promise<{ created: boolean }> {
    // The organization can turn the feature off (Omar's decision, 11 Dec 2026). Off means no row
    // and no email, so nothing reaches the customer and nothing waits to be answered later.
    if (!(await this.settings.csatEnabled(tenant.organizationId))) return { created: false };

    const ticket = await this.prisma.scoped.ticket.findFirst({
      where: { id: ticketId, organizationId: tenant.organizationId, deletedAt: null },
      select: { id: true, ticketNumber: true, subject: true, status: true, customerId: true }
    });
    if (!ticket) return { created: false };
    if (ticket.status !== 'resolved') return { created: false };

    const existing = await this.prisma.scoped.customerSatisfaction.findUnique({ where: { ticketId } });
    if (existing) return { created: false };

    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    try {
      await this.prisma.scoped.customerSatisfaction.create({
        data: {
          organizationId: tenant.organizationId,
          ticketId,
          customerId: ticket.customerId,
          requestTokenHash: sha256(token),
          requestSentAt: now,
          requestExpiresAt: new Date(now.getTime() + REQUEST_TTL_MS)
        }
      });
    } catch (caught) {
      // Two resolves in the same instant: the unique key keeps one request, and the loser leaves.
      if (typeof caught === 'object' && caught !== null && (caught as { code?: string }).code === 'P2002') return { created: false };
      throw caught;
    }

    const customer = await this.prisma.scoped.customer.findFirst({
      where: { id: ticket.customerId, organizationId: tenant.organizationId },
      select: { email: true, fullName: true }
    });
    if (customer?.email) {
      const link = `${this.config.get<string>('APP_URL') ?? ''}/portal/rate?token=${token}`;
      await this.mail.send({
        to: customer.email,
        subject: `قيّم خدمتنا في تذكرة ${ticket.ticketNumber}`,
        text: `مرحبًا ${customer.fullName},\n\nبعد إغلاق تذكرتك "${ticket.subject}" حابين نعرف رأيك: من ١ لـ٥.\n${link}\n\nالرابط صالح ٣٠ يومًا، والتقييم مرة واحدة لكل تذكرة.\n`,
        template: 'csat_request',
        dedupeKey: `csat-request:${ticketId}`,
        organizationId: tenant.organizationId
      });
    }
    this.logger.log(`Asked for a rating on ticket ${ticketId}`);
    return { created: true };
  }

  /** What the portal shows beside a ticket: the rating if there is one, and whether it can be given. */
  async forTicket(tenant: TenantContext, ticketId: string): Promise<CsatRow> {
    const customerId = this.customerOf(tenant);
    const ticket = await this.prisma.scoped.ticket.findFirst({
      where: { id: ticketId, customerId, deletedAt: null },
      select: { id: true, status: true }
    });
    if (!ticket) throw new NotFoundException({ code: 'TICKET_NOT_FOUND', message: 'Ticket not found' });

    const row = await this.prisma.scoped.customerSatisfaction.findUnique({ where: { ticketId } });
    const enabled = await this.settings.csatEnabled(tenant.organizationId);
    return {
      ticketId,
      rating: row?.rating ?? null,
      comment: row?.comment ?? null,
      submittedAt: row?.submittedAt ?? null,
      requestSentAt: row?.requestSentAt ?? null,
      canRate: enabled && row !== null && row.rating === null && ticket.status === 'resolved',
      enabled
    };
  }

  /**
   * The customer's answer. Once per ticket, only on a resolved ticket of their own, and never
   * editable: docs/06 §6 says a wrong rating is hidden by an owner, not rewritten by the customer.
   */
  async submit(tenant: TenantContext, ticketId: string, input: { rating: number; comment?: string | null }): Promise<CsatRow> {
    const customerId = this.customerOf(tenant);
    const ticket = await this.prisma.scoped.ticket.findFirst({
      where: { id: ticketId, customerId, deletedAt: null },
      select: { id: true, status: true }
    });
    if (!ticket) throw new NotFoundException({ code: 'TICKET_NOT_FOUND', message: 'Ticket not found' });

    if (!(await this.settings.csatEnabled(tenant.organizationId))) {
      throw new ForbiddenException({ code: 'CSAT_DISABLED', message: 'This organization does not collect ratings' });
    }
    const row = await this.prisma.scoped.customerSatisfaction.findUnique({ where: { ticketId } });
    if (!row) throw new BadRequestException({ code: 'CSAT_NOT_REQUESTED', message: 'This ticket was not rated-requested yet' });
    if (row.rating !== null) throw new ConflictException({ code: 'CSAT_ALREADY_RATED', message: 'This ticket already has a rating' });
    if (ticket.status !== 'resolved') {
      throw new BadRequestException({ code: 'CSAT_TICKET_NOT_RESOLVED', message: 'A ticket can be rated once it is resolved' });
    }

    const now = new Date();
    await this.prisma.scoped.customerSatisfaction.update({
      where: { ticketId },
      data: { rating: input.rating, comment: input.comment ?? null, submittedAt: now, requestTokenHash: null }
    });
    return this.forTicket(tenant, ticketId);
  }

  /** Average and satisfaction share over the answers submitted in the window (docs/06 §6). */
  async summary(tenant: TenantContext, range: { from: Date; to: Date }): Promise<CsatSummary> {
    const rows = await this.prisma.scoped.customerSatisfaction.findMany({
      where: {
        organizationId: tenant.organizationId,
        rating: { not: null },
        hiddenAt: null,
        submittedAt: { gte: range.from, lte: range.to }
      },
      select: { rating: true }
    });
    if (rows.length === 0) return { responses: 0, average: null, satisfactionPercent: null };
    const ratings = rows.map((row) => row.rating ?? 0);
    const total = ratings.reduce((sum, rating) => sum + rating, 0);
    const happy = ratings.filter((rating) => rating >= 4).length;
    return {
      responses: ratings.length,
      average: Math.round((total / ratings.length) * 10) / 10,
      satisfactionPercent: Math.round((happy / ratings.length) * 1000) / 10
    };
  }

  private customerOf(tenant: TenantContext): string {
    if (!tenant.customerId) {
      throw new BadRequestException({ code: 'PORTAL_SCOPE_INVALID', message: 'This session is not a portal session' });
    }
    return tenant.customerId;
  }
}
