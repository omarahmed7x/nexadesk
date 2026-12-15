import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { EntitlementsService } from '../billing/entitlements.service';
import { CsatService } from '../csat/csat.service';
import { AuditService } from '../audit/audit.service';
import { SlaService, type TicketSla } from '../sla/sla.service';
import { StorageService } from '../storage/storage.service';
import { csvFilename, toCsv } from '../reports/csv';
import type { TenantContext } from '../../database/tenant-context';
import { checkTransition, transitionsFrom, type TicketStatus } from './domain/ticket-state.machine';
import { ticketScopeAnd } from './ticket-scope';

export interface TicketRow {
  id: string;
  ticketNumber: string;
  subject: string;
  status: string;
  priority: string;
  customerId: string;
  customerName: string;
  departmentId: string | null;
  assignedMembershipId: string | null;
  lastActivityAt: Date;
  createdAt: Date;
  messageCount: number;
  version: number;
  tags: TicketTagRef[];
}

export interface TicketList {
  items: TicketRow[];
  total: number;
}

export type TicketPriorityValue = 'low' | 'normal' | 'high' | 'urgent';

/** The filters a ticket list, an export and a saved filter all share. */
export interface TicketFilterQuery {
  search?: string;
  status?: TicketStatus;
  priority?: TicketPriorityValue;
  departmentId?: string;
  assignedToMe?: boolean;
  tagId?: string;
}

export interface TicketListQuery extends TicketFilterQuery {
  limit: number;
  offset: number;
}

export interface SavedTicketFilterRow {
  id: string;
  name: string;
  query: TicketFilterQuery;
  createdAt: Date;
}

export type BulkAction =
  | { action: 'assign'; membershipId: string | null }
  | { action: 'status'; status: TicketStatus; reason?: string | null }
  | { action: 'priority'; priority: TicketPriorityValue }
  | { action: 'department'; departmentId: string | null };

export interface BulkResult {
  updated: string[];
  failed: Array<{ id: string; code: string; message: string }>;
}

export interface CreateTicketInput {
  subject: string;
  description: string;
  customerId: string;
  departmentId?: string | null;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
}

export interface AllowedTransition {
  to: TicketStatus;
  requiresReason: boolean;
  requiresPublicReply: boolean;
}

export interface TicketTagRow {
  id: string;
  name: string;
  color: string | null;
  ticketCount: number;
}

export interface TicketTagRef {
  id: string;
  name: string;
  color: string | null;
}

export interface TicketAttachmentRow {
  id: string;
  fileId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: Date;
}

export interface TicketActivityRow {
  id: string;
  action: string;
  field: string | null;
  fromValue: string | null;
  toValue: string | null;
  actorName: string | null;
  createdAt: Date;
}

export interface TicketMessageRow {
  id: string;
  authorType: string;
  authorName: string | null;
  messageType: string;
  body: string;
  isInternal: boolean;
  createdAt: Date;
}

@Injectable()
export class TicketsService {
  private readonly logger = new Logger(TicketsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly sla: SlaService,
    private readonly entitlements: EntitlementsService,
    private readonly csat: CsatService,
    private readonly audit: AuditService
  ) {}

  /**
   * The ticket number comes from a counter row locked inside the same transaction that
   * inserts the ticket. Two agents creating a ticket at the same moment get consecutive
   * numbers; MAX() + 1 would hand both of them the same one.
   */
  async create(tenant: TenantContext, input: CreateTicketInput): Promise<TicketRow> {
    // The plan's monthly ticket allowance is enforced here, before any row is written.
    await this.entitlements.assertWithin(tenant, 'tickets');
    const customer = await this.prisma.scoped.customer.findFirst({
      where: { id: input.customerId, organizationId: tenant.organizationId, deletedAt: null },
      select: { id: true }
    });
    if (!customer) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' });

    // A department id from another organization is refused here, not left to the foreign key,
    // which would happily accept it because the row exists somewhere in the database.
    if (input.departmentId) {
      const department = await this.prisma.scoped.department.findFirst({
        where: { id: input.departmentId, organizationId: tenant.organizationId, deletedAt: null },
        select: { id: true }
      });
      if (!department) {
        throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found' });
      }
    }

    const organization = await this.prisma.scoped.organization.findUniqueOrThrow({
      where: { id: tenant.organizationId },
      select: { slug: true }
    });

    const created = await this.prisma.withTenantTransaction(tenant, async (tx) => {
      // Lock the counter row for this organization, then take the next number. The lock is
      // what makes two simultaneous creates consecutive instead of identical.
      const counter = await tx.$queryRaw<Array<{ last_number: number }>>`
        SELECT last_number FROM ticket_counters
        WHERE organization_id = ${tenant.organizationId}::uuid
        FOR UPDATE
      `;
      let number: number;
      if (counter.length === 0) {
        number = 1;
        await tx.$executeRaw`
          INSERT INTO ticket_counters (organization_id, last_number, updated_at)
          VALUES (${tenant.organizationId}::uuid, ${number}, now())
        `;
      } else {
        number = Number(counter[0]!.last_number) + 1;
        await tx.$executeRaw`
          UPDATE ticket_counters SET last_number = ${number}, updated_at = now()
          WHERE organization_id = ${tenant.organizationId}::uuid
        `;
      }
      const prefix = organization.slug.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'TICKET';

      const ticket = await tx.ticket.create({
        data: {
          organizationId: tenant.organizationId,
          ticketNumber: `${prefix}-${number}`,
          subject: input.subject,
          description: input.description,
          customerId: input.customerId,
          departmentId: input.departmentId ?? null,
          priority: input.priority ?? 'normal',
          createdByMembershipId: tenant.membershipId || null
        }
      });
      await tx.ticketActivity.create({
        data: {
          organizationId: tenant.organizationId,
          ticketId: ticket.id,
          actorMembershipId: tenant.membershipId || null,
          action: 'created',
          toValue: 'open'
        }
      });
      return ticket;
    });

    await this.sla.ensureForTicket(tenant, created);
    return this.get(tenant, created.id);
  }

  /**
   * One place builds the ticket list `where`, so the list, the CSV export and a saved filter can
   * never drift apart: the data scope rides as its own AND clause so a search OR cannot widen it.
   */
  private listWhere(tenant: TenantContext, query: TicketFilterQuery): Prisma.TicketWhereInput {
    return {
      organizationId: tenant.organizationId,
      deletedAt: null,
      ...ticketScopeAnd(tenant),
      ...(query.status ? { status: query.status } : {}),
      ...(query.priority ? { priority: query.priority } : {}),
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      ...(query.assignedToMe ? { assignedMembershipId: tenant.membershipId } : {}),
      ...(query.tagId ? { tagLinks: { some: { tagId: query.tagId } } } : {}),
      ...(query.search
        ? {
            OR: [
              { subject: { contains: query.search, mode: 'insensitive' as const } },
              { ticketNumber: { contains: query.search, mode: 'insensitive' as const } }
            ]
          }
        : {})
    };
  }

  async list(tenant: TenantContext, query: TicketListQuery): Promise<TicketList> {
    const where = this.listWhere(tenant, query);

    const [rows, total] = await Promise.all([
      this.prisma.scoped.ticket.findMany({
        where,
        orderBy: { lastActivityAt: 'desc' },
        take: query.limit,
        skip: query.offset,
        include: {
          customer: { select: { fullName: true } },
          _count: { select: { messages: true } },
          tagLinks: { include: { tag: true } }
        }
      }),
      this.prisma.scoped.ticket.count({ where })
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        ticketNumber: row.ticketNumber,
        subject: row.subject,
        status: row.status,
        priority: row.priority,
        customerId: row.customerId,
        customerName: row.customer.fullName,
        departmentId: row.departmentId,
        assignedMembershipId: row.assignedMembershipId,
        lastActivityAt: row.lastActivityAt,
        createdAt: row.createdAt,
        messageCount: row._count.messages,
        version: row.version,
        tags: row.tagLinks.map((link) => ({ id: link.tag.id, name: link.tag.name, color: link.tag.color }))
      })),
      total
    };
  }

  /**
   * TKT-09: the same rows the list shows, as a CSV download. It runs through `listWhere`, so the
   * export can never show a ticket the caller is not allowed to see; the cap is a guard against a
   * download turning into a full table scan.
   */
  async exportCsv(tenant: TenantContext, query: TicketFilterQuery): Promise<{ filename: string; body: string }> {
    const rows = await this.prisma.scoped.ticket.findMany({
      where: this.listWhere(tenant, query),
      orderBy: { lastActivityAt: 'desc' },
      take: 5000,
      include: { customer: { select: { fullName: true } }, department: { select: { name: true } } }
    });

    const memberIds = [...new Set(rows.map((row) => row.assignedMembershipId).filter((id): id is string => Boolean(id)))];
    const members = memberIds.length
      ? await this.prisma.scoped.membership.findMany({
          where: { id: { in: memberIds }, organizationId: tenant.organizationId },
          select: { id: true, user: { select: { fullName: true } } }
        })
      : [];
    const assigneeName = new Map(members.map((member) => [member.id, member.user.fullName]));

    const header = [
      'Ticket',
      'Subject',
      'Status',
      'Priority',
      'Customer',
      'Department',
      'Assignee',
      'Created at',
      'Last activity',
      'Resolved at'
    ];
    const body = toCsv([
      header,
      ...rows.map((row) => [
        row.ticketNumber,
        row.subject,
        row.status,
        row.priority,
        row.customer.fullName,
        row.department?.name ?? '',
        row.assignedMembershipId ? assigneeName.get(row.assignedMembershipId) ?? '' : '',
        row.createdAt.toISOString(),
        row.lastActivityAt.toISOString(),
        row.resolvedAt?.toISOString() ?? ''
      ])
    ]);
    return { filename: csvFilename('tickets', new Date()), body };
  }

  /**
   * TKT-08: one action across many tickets.
   *
   * Each ticket goes through the same service call a single action uses, so the state machine, the
   * per-transition permission and the version check apply exactly as they do on the ticket page.
   * A ticket that fails is reported and the rest still go through: refusing the whole batch because
   * one ticket is in the wrong state would make the feature useless on a real queue.
   */
  async bulk(tenant: TenantContext, ticketIds: string[], input: BulkAction): Promise<BulkResult> {
    const ids = [...new Set(ticketIds)];
    const result: BulkResult = { updated: [], failed: [] };

    for (const id of ids) {
      try {
        if (input.action === 'assign') {
          await this.assign(tenant, id, input.membershipId);
        } else if (input.action === 'status') {
          const ticket = await this.get(tenant, id);
          await this.changeStatus(tenant, id, {
            status: input.status,
            reason: input.reason ?? null,
            version: ticket.version
          });
        } else if (input.action === 'priority') {
          const ticket = await this.get(tenant, id);
          await this.changePriority(tenant, id, { priority: input.priority, version: ticket.version });
        } else {
          await this.changeDepartment(tenant, id, input.departmentId);
        }
        result.updated.push(id);
      } catch (caught) {
        // A refused ticket is data for the caller; anything that is not an HTTP-level refusal is a
        // real fault and must not be reported as "this ticket could not be changed".
        if (!(caught instanceof HttpException)) throw caught;
        const body = caught.getResponse() as { code?: string; message?: string } | string;
        result.failed.push({
          id,
          code: typeof body === 'string' ? 'BULK_ITEM_FAILED' : body.code ?? 'BULK_ITEM_FAILED',
          message: typeof body === 'string' ? body : body.message ?? 'The ticket was not changed'
        });
      }
    }

    return result;
  }

  /** TKT-19: moving a ticket between departments, with the same tenant checks as assignment. */
  async changeDepartment(tenant: TenantContext, ticketId: string, departmentId: string | null): Promise<TicketRow> {
    if (!tenant.permissions.has('tickets.transfer')) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Transferring a ticket between departments needs tickets.transfer',
        details: { missing: ['tickets.transfer'] }
      });
    }
    const ticket = await this.get(tenant, ticketId);
    if (departmentId) {
      const department = await this.prisma.scoped.department.findFirst({
        where: { id: departmentId, organizationId: tenant.organizationId, deletedAt: null },
        select: { id: true }
      });
      if (!department) throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found' });
    }

    await this.prisma.withTenantTransaction(tenant, async (tx) => {
      await tx.ticket.update({
        where: { id: ticketId },
        data: { departmentId, lastActivityAt: new Date() }
      });
      await tx.ticketActivity.create({
        data: {
          organizationId: tenant.organizationId,
          ticketId,
          actorMembershipId: tenant.membershipId || null,
          action: 'department_changed',
          field: 'department_id',
          fromValue: ticket.departmentId,
          toValue: departmentId
        }
      });
    });
    await this.audit.record(tenant, {
      action: 'ticket.department_changed',
      entityType: 'ticket',
      entityId: ticketId,
      before: { departmentId: ticket.departmentId },
      after: { departmentId }
    });
    return this.get(tenant, ticketId);
  }

  /**
   * TKT-35: a ticket is archived, never destroyed.
   *
   * The row stays, the messages and attachments stay, and every report that already counted it
   * keeps counting it: `deletedAt` only takes it out of the working lists and out of direct access,
   * which is what the retention rule in docs/06 §1 asks for. The trail records who archived it.
   */
  async archive(tenant: TenantContext, ticketId: string): Promise<void> {
    const ticket = await this.get(tenant, ticketId);
    const now = new Date();
    await this.prisma.withTenantTransaction(tenant, async (tx) => {
      await tx.ticket.update({ where: { id: ticketId }, data: { deletedAt: now, lastActivityAt: now } });
      await tx.ticketActivity.create({
        data: {
          organizationId: tenant.organizationId,
          ticketId,
          actorMembershipId: tenant.membershipId || null,
          action: 'archived',
          field: 'deleted_at',
          fromValue: null,
          toValue: now.toISOString()
        }
      });
    });
    await this.audit.record(tenant, {
      action: 'ticket.archived',
      entityType: 'ticket',
      entityId: ticketId,
      before: { status: ticket.status, ticketNumber: ticket.ticketNumber },
      after: { archived: true }
    });
  }

  /** TKT-06: the caller's own saved views. Another member's filters are never returned. */
  async listFilters(tenant: TenantContext): Promise<SavedTicketFilterRow[]> {
    const rows = await this.prisma.scoped.savedTicketFilter.findMany({
      where: { organizationId: tenant.organizationId, membershipId: tenant.membershipId },
      orderBy: { createdAt: 'asc' }
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      query: row.query as TicketFilterQuery,
      createdAt: row.createdAt
    }));
  }

  async createFilter(tenant: TenantContext, input: { name: string; query: TicketFilterQuery }): Promise<SavedTicketFilterRow> {
    const existing = await this.prisma.scoped.savedTicketFilter.findFirst({
      where: { organizationId: tenant.organizationId, membershipId: tenant.membershipId, name: input.name },
      select: { id: true }
    });
    if (existing) {
      throw new ConflictException({ code: 'FILTER_EXISTS', message: 'You already saved a filter with that name' });
    }
    const created = await this.prisma.scoped.savedTicketFilter.create({
      data: {
        organizationId: tenant.organizationId,
        membershipId: tenant.membershipId,
        name: input.name,
        query: input.query as Prisma.InputJsonValue
      }
    });
    return {
      id: created.id,
      name: created.name,
      query: created.query as TicketFilterQuery,
      createdAt: created.createdAt
    };
  }

  async deleteFilter(tenant: TenantContext, id: string): Promise<void> {
    const deleted = await this.prisma.scoped.savedTicketFilter.deleteMany({
      where: { id, organizationId: tenant.organizationId, membershipId: tenant.membershipId }
    });
    if (deleted.count === 0) {
      throw new NotFoundException({ code: 'FILTER_NOT_FOUND', message: 'Filter not found' });
    }
  }

  async get(
    tenant: TenantContext,
    id: string
  ): Promise<
    TicketRow & { description: string; firstResponseAt: Date | null; allowedTransitions: AllowedTransition[]; sla: TicketSla | null }
  > {
    const row = await this.prisma.scoped.ticket.findFirst({
      // Same scope as the list: an id outside it is a 404, not a hint that the ticket exists.
      where: { id, organizationId: tenant.organizationId, deletedAt: null, ...ticketScopeAnd(tenant) },
      include: {
        customer: { select: { fullName: true } },
        _count: { select: { messages: true } },
        tagLinks: { include: { tag: true } }
      }
    });
    if (!row) throw new NotFoundException({ code: 'TICKET_NOT_FOUND', message: 'Ticket not found' });
    // The screen offers exactly the moves the server would accept: same table, filtered by
    // the caller's permissions. A button that is missing here is refused there too.
    const allowedTransitions = transitionsFrom(row.status as TicketStatus)
      .filter((rule) => tenant.permissions.has(rule.permission))
      .map((rule) => ({
        to: rule.to,
        requiresReason: Boolean(rule.requiresReason),
        requiresPublicReply: Boolean(rule.requiresPublicReply)
      }));

    return {
      id: row.id,
      ticketNumber: row.ticketNumber,
      subject: row.subject,
      description: row.description,
      allowedTransitions,
      sla: await this.sla.forTicket(tenant, row.id),
      firstResponseAt: row.firstResponseAt,
      tags: row.tagLinks.map((link) => ({ id: link.tag.id, name: link.tag.name, color: link.tag.color })),
      status: row.status,
      priority: row.priority,
      customerId: row.customerId,
      customerName: row.customer.fullName,
      departmentId: row.departmentId,
      assignedMembershipId: row.assignedMembershipId,
      lastActivityAt: row.lastActivityAt,
      createdAt: row.createdAt,
      messageCount: row._count.messages,
      version: row.version
    };
  }

  /**
   * Internal notes are filtered here, on the server, for every caller that does not hold
   * tickets.note.internal. A customer-facing view must never receive them at all.
   */
  async listMessages(tenant: TenantContext, ticketId: string, includeInternal: boolean): Promise<TicketMessageRow[]> {
    await this.get(tenant, ticketId);
    const canSeeInternal = includeInternal && tenant.permissions.has('tickets.note.internal');
    const rows = await this.prisma.scoped.ticketMessage.findMany({
      where: {
        ticketId,
        organizationId: tenant.organizationId,
        deletedAt: null,
        ...(canSeeInternal ? {} : { isInternal: false })
      },
      orderBy: { createdAt: 'asc' }
    });
    const authorIds = [...new Set(rows.map((row) => row.authorMembershipId).filter((id): id is string => Boolean(id)))];
    const authors =
      authorIds.length === 0
        ? []
        : await this.prisma.scoped.membership.findMany({
            where: { id: { in: authorIds }, organizationId: tenant.organizationId },
            select: { id: true, user: { select: { fullName: true } } }
          });
    const names = new Map(authors.map((author) => [author.id, author.user.fullName]));
    return rows.map((row) => ({
      id: row.id,
      authorType: row.authorType,
      authorName: row.authorMembershipId ? names.get(row.authorMembershipId) ?? null : null,
      messageType: row.messageType,
      body: row.body,
      isInternal: row.isInternal,
      createdAt: row.createdAt
    }));
  }

  async addAttachment(
    tenant: TenantContext,
    ticketId: string,
    file: { originalName: string; mimeType: string; body: Buffer }
  ): Promise<TicketAttachmentRow> {
    await this.get(tenant, ticketId);
    await this.entitlements.assertWithin(tenant, 'storage', file.body.byteLength);
    const extension = /\.([A-Za-z0-9]{1,8})$/.exec(file.originalName)?.[0] ?? '';
    const stored = await this.storage.put(tenant.organizationId, file.body, extension);

    const attachment = await this.prisma.withTenantTransaction(tenant, async (tx) => {
      const storedFile = await tx.storedFile.create({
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
          entityType: 'ticket',
          entityId: ticketId
        }
      });
      const link = await tx.ticketAttachment.create({
        data: {
          organizationId: tenant.organizationId,
          ticketId,
          fileId: storedFile.id,
          createdByMembershipId: tenant.membershipId || null
        }
      });
      await tx.ticketActivity.create({
        data: {
          organizationId: tenant.organizationId,
          ticketId,
          actorMembershipId: tenant.membershipId || null,
          action: 'attachment_added',
          toValue: file.originalName
        }
      });
      await tx.ticket.update({ where: { id: ticketId }, data: { lastActivityAt: new Date() } });
      return { link, storedFile };
    });

    return {
      id: attachment.link.id,
      fileId: attachment.storedFile.id,
      originalName: attachment.storedFile.originalName,
      mimeType: attachment.storedFile.mimeType,
      sizeBytes: Number(attachment.storedFile.sizeBytes),
      createdAt: attachment.storedFile.createdAt
    };
  }

  async listAttachments(tenant: TenantContext, ticketId: string): Promise<TicketAttachmentRow[]> {
    await this.get(tenant, ticketId);
    const rows = await this.prisma.scoped.ticketAttachment.findMany({
      where: { ticketId, organizationId: tenant.organizationId },
      orderBy: { createdAt: 'asc' },
      include: { file: true }
    });
    return rows.map((row) => ({
      id: row.id,
      fileId: row.fileId,
      originalName: row.file.originalName,
      mimeType: row.file.mimeType,
      sizeBytes: Number(row.file.sizeBytes),
      createdAt: row.file.createdAt
    }));
  }

  /** The bytes are read only after the tenant check, and only for a file linked to this ticket. */
  async readAttachment(
    tenant: TenantContext,
    ticketId: string,
    attachmentId: string
  ): Promise<{ name: string; mimeType: string; body: Buffer }> {
    await this.get(tenant, ticketId);
    const row = await this.prisma.scoped.ticketAttachment.findFirst({
      where: { id: attachmentId, ticketId, organizationId: tenant.organizationId },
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

  async listTags(tenant: TenantContext): Promise<TicketTagRow[]> {
    const rows = await this.prisma.scoped.ticketTag.findMany({
      where: { organizationId: tenant.organizationId },
      orderBy: { name: 'asc' },
      include: { _count: { select: { links: true } } }
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      color: row.color,
      ticketCount: row._count.links
    }));
  }

  async createTag(tenant: TenantContext, input: { name: string; color?: string | null }): Promise<TicketTagRow> {
    const existing = await this.prisma.scoped.ticketTag.findFirst({
      where: { organizationId: tenant.organizationId, name: input.name },
      select: { id: true }
    });
    if (existing) throw new BadRequestException({ code: 'TAG_EXISTS', message: 'That tag already exists' });
    const tag = await this.prisma.scoped.ticketTag.create({
      data: { organizationId: tenant.organizationId, name: input.name, color: input.color ?? null }
    });
    return { id: tag.id, name: tag.name, color: tag.color, ticketCount: 0 };
  }

  /** Setting the whole set keeps the screen simple and the result predictable. */
  async setTicketTags(tenant: TenantContext, ticketId: string, tagIds: string[]): Promise<TicketTagRef[]> {
    await this.get(tenant, ticketId);
    const unique = [...new Set(tagIds)];
    if (unique.length > 0) {
      const found = await this.prisma.scoped.ticketTag.findMany({
        where: { id: { in: unique }, organizationId: tenant.organizationId },
        select: { id: true }
      });
      if (found.length !== unique.length) {
        throw new NotFoundException({ code: 'TAG_NOT_FOUND', message: 'One of the tags does not exist here' });
      }
    }

    await this.prisma.withTenantTransaction(tenant, async (tx) => {
      const current = await tx.ticketTagLink.findMany({ where: { ticketId, organizationId: tenant.organizationId } });
      const currentIds = new Set(current.map((link) => link.tagId));
      const toRemove = current.filter((link) => !unique.includes(link.tagId));
      const toAdd = unique.filter((tagId) => !currentIds.has(tagId));

      if (toRemove.length > 0) {
        await tx.ticketTagLink.deleteMany({ where: { id: { in: toRemove.map((link) => link.id) } } });
      }
      for (const tagId of toAdd) {
        await tx.ticketTagLink.create({
          data: { organizationId: tenant.organizationId, ticketId, tagId }
        });
      }
      if (toRemove.length > 0 || toAdd.length > 0) {
        await tx.ticketActivity.create({
          data: {
            organizationId: tenant.organizationId,
            ticketId,
            actorMembershipId: tenant.membershipId || null,
            action: 'tags_changed',
            toValue: unique.length ? `${unique.length}` : null
          }
        });
        await tx.ticket.update({ where: { id: ticketId }, data: { lastActivityAt: new Date() } });
      }
    });

    const links = await this.prisma.scoped.ticketTagLink.findMany({
      where: { ticketId, organizationId: tenant.organizationId },
      include: { tag: true }
    });
    return links.map((link) => ({ id: link.tag.id, name: link.tag.name, color: link.tag.color }));
  }

  /** The activity feed is append-only: it records what happened, never what should happen. */
  async listActivity(tenant: TenantContext, ticketId: string): Promise<TicketActivityRow[]> {
    await this.get(tenant, ticketId);
    const rows = await this.prisma.scoped.ticketActivity.findMany({
      where: { ticketId, organizationId: tenant.organizationId },
      orderBy: { createdAt: 'desc' }
    });
    const actorIds = [...new Set(rows.map((row) => row.actorMembershipId).filter((id): id is string => Boolean(id)))];
    const actors =
      actorIds.length === 0
        ? []
        : await this.prisma.scoped.membership.findMany({
            where: { id: { in: actorIds }, organizationId: tenant.organizationId },
            select: { id: true, user: { select: { fullName: true } } }
          });
    const names = new Map(actors.map((actor) => [actor.id, actor.user.fullName]));
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      field: row.field,
      fromValue: row.fromValue,
      toValue: row.toValue,
      actorName: row.actorMembershipId ? names.get(row.actorMembershipId) ?? null : null,
      createdAt: row.createdAt
    }));
  }

  async addMessage(
    tenant: TenantContext,
    ticketId: string,
    input: { body: string; isInternal: boolean }
  ): Promise<TicketMessageRow> {
    const ticket = await this.get(tenant, ticketId);
    if (input.isInternal && !tenant.permissions.has('tickets.note.internal')) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Internal notes need tickets.note.internal' });
    }
    if (!input.isInternal && !tenant.permissions.has('tickets.reply')) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Replies need tickets.reply' });
    }
    if (ticket.status === 'closed') {
      throw new ConflictException({ code: 'TICKET_INVALID_TRANSITION', message: 'A closed ticket must be reopened first' });
    }

    const message = await this.prisma.withTenantTransaction(tenant, async (tx) => {
      const row = await tx.ticketMessage.create({
        data: {
          organizationId: tenant.organizationId,
          ticketId,
          authorType: 'membership',
          authorMembershipId: tenant.membershipId || null,
          messageType: input.isInternal ? 'note' : 'reply',
          body: input.body,
          isInternal: input.isInternal
        }
      });
      // The first public reply from the team is what stops the first-response clock.
      const isFirstResponse = !input.isInternal && !ticket.firstResponseAt;
      await tx.ticket.update({
        where: { id: ticketId },
        data: {
          lastActivityAt: new Date(),
          ...(isFirstResponse ? { firstResponseAt: new Date() } : {})
        }
      });
      if (isFirstResponse) await this.sla.markFirstResponse(tenant, ticketId);
      return row;
    });

    return {
      id: message.id,
      authorType: message.authorType,
      authorName: null,
      messageType: message.messageType,
      body: message.body,
      isInternal: message.isInternal,
      createdAt: message.createdAt
    };
  }

  /**
   * The state machine decides; this method only carries the decision out. `version` is the
   * optimistic lock: two agents moving the same ticket at once, the second gets 409 instead
   * of silently overwriting the first.
   */
  async changeStatus(
    tenant: TenantContext,
    ticketId: string,
    input: { status: TicketStatus; reason?: string | null; version: number }
  ): Promise<TicketRow & { description: string; firstResponseAt: Date | null }> {
    const ticket = await this.get(tenant, ticketId);
    const messages = await this.listMessages(tenant, ticketId, true);
    const hasPublicReply = messages.some((message) => !message.isInternal && message.authorType === 'membership');

    const decision = checkTransition(ticket.status as TicketStatus, input.status, {
      permissions: [...tenant.permissions],
      hasPublicReply,
      reason: input.reason
    });
    if (!decision.ok) {
      if (decision.code === 'FORBIDDEN') throw new ForbiddenException({ code: decision.code, message: decision.message });
      if (decision.code === 'TICKET_INVALID_TRANSITION') {
        throw new ConflictException({ code: decision.code, message: decision.message });
      }
      throw new BadRequestException({ code: decision.code, message: decision.message });
    }

    const now = new Date();
    await this.prisma.withTenantTransaction(tenant, async (tx) => {
      const updated = await tx.ticket.updateMany({
        where: { id: ticketId, organizationId: tenant.organizationId, version: input.version },
        data: {
          status: input.status,
          version: { increment: 1 },
          lastActivityAt: now,
          ...(input.status === 'resolved' ? { resolvedAt: now } : {}),
          ...(input.status === 'closed' ? { closedAt: now } : {}),
          ...(input.status === 'reopened'
            ? { reopenCount: { increment: 1 }, resolvedAt: null, closedAt: null }
            : {})
        }
      });
      if (updated.count === 0) {
        throw new ConflictException({
          code: 'TICKET_CONFLICT',
          message: 'This ticket changed since you loaded it'
        });
      }
      await tx.ticketActivity.create({
        data: {
          organizationId: tenant.organizationId,
          ticketId,
          actorMembershipId: tenant.membershipId || null,
          action: 'status_changed',
          field: 'status',
          fromValue: ticket.status,
          toValue: input.status,
          ...(input.reason ? { metadata: { reason: input.reason } } : {})
        }
      });
      // The SLA clocks follow the ticket: resolved and closed finish them, reopening restarts,
      // and waiting on the customer pauses them when the policy asks for that.
      if (input.status === 'resolved' || input.status === 'closed') {
        await this.sla.syncResolution(tenant, ticketId, now);
      } else if (input.status === 'reopened') {
        await this.sla.syncResolution(tenant, ticketId, null);
      } else if (input.status === 'pending') {
        await this.sla.pause(tenant, ticketId);
      } else {
        await this.sla.resume(tenant, ticketId);
      }
    });

    await this.audit.record(tenant, {
      action: 'ticket.status_changed',
      entityType: 'ticket',
      entityId: ticketId,
      before: { status: ticket.status },
      after: { status: input.status }
    });

    // A rating request goes out on `resolved`, not `closed` (docs/06 §6). It is best effort: a
    // mail problem must not turn a successful status change into an error for the agent, and the
    // unique key on the ticket means a reopened-then-resolved ticket is not asked twice.
    if (input.status === 'resolved') {
      await this.csat.requestFor(tenant, ticketId).catch((caught: Error) => {
        this.logger.warn(`Could not open the rating request for ticket ${ticketId}: ${caught.message}`);
      });
    }

    return this.get(tenant, ticketId);
  }

  /**
   * BRL-03: the priority is what selects the SLA policy, so changing it re-plans both deadlines
   * from the ticket's creation time. The move itself is recorded in the activity feed, and a
   * version mismatch is refused the same way a status change is.
   */
  async changePriority(
    tenant: TenantContext,
    ticketId: string,
    input: { priority: 'low' | 'normal' | 'high' | 'urgent'; version: number }
  ): Promise<TicketRow> {
    const ticket = await this.get(tenant, ticketId);
    if (ticket.priority === input.priority) return ticket;

    await this.prisma.withTenantTransaction(tenant, async (tx) => {
      const updated = await tx.ticket.updateMany({
        where: { id: ticketId, organizationId: tenant.organizationId, version: input.version },
        data: { priority: input.priority, version: { increment: 1 }, lastActivityAt: new Date() }
      });
      if (updated.count === 0) {
        throw new ConflictException({ code: 'TICKET_CONFLICT', message: 'This ticket changed since you loaded it' });
      }
      await tx.ticketActivity.create({
        data: {
          organizationId: tenant.organizationId,
          ticketId,
          actorMembershipId: tenant.membershipId || null,
          action: 'priority_changed',
          field: 'priority',
          fromValue: ticket.priority,
          toValue: input.priority
        }
      });
    });

    await this.sla.replanForPriority(tenant, { id: ticketId, priority: input.priority, createdAt: ticket.createdAt });
    await this.audit.record(tenant, {
      action: 'ticket.priority_changed',
      entityType: 'ticket',
      entityId: ticketId,
      before: { priority: ticket.priority },
      after: { priority: input.priority }
    });
    return this.get(tenant, ticketId);
  }

  async assign(
    tenant: TenantContext,
    ticketId: string,
    membershipId: string | null
  ): Promise<TicketRow & { description: string; firstResponseAt: Date | null }> {
    const ticket = await this.get(tenant, ticketId);
    // `tickets.assign.self` is the narrow right: it reaches the caller's own membership and
    // nothing else. Handing the ticket to somebody else needs `tickets.assign` (docs/05 §2.2).
    if (!tenant.permissions.has('tickets.assign') && membershipId !== tenant.membershipId) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Assigning a ticket to somebody else needs tickets.assign',
        details: { missing: ['tickets.assign'] }
      });
    }
    if (membershipId) {
      const member = await this.prisma.scoped.membership.findFirst({
        where: { id: membershipId, organizationId: tenant.organizationId, deletedAt: null },
        select: { id: true }
      });
      if (!member) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND', message: 'Member not found' });
    }
    await this.prisma.withTenantTransaction(tenant, async (tx) => {
      await tx.ticket.update({
        where: { id: ticketId },
        data: {
          assignedMembershipId: membershipId,
          lastActivityAt: new Date(),
          ...(ticket.status === 'open' && membershipId ? { status: 'in_progress' as const } : {})
        }
      });
      await tx.ticketActivity.create({
        data: {
          organizationId: tenant.organizationId,
          ticketId,
          actorMembershipId: tenant.membershipId || null,
          action: membershipId ? 'assigned' : 'unassigned',
          field: 'assigned_membership_id',
          fromValue: ticket.assignedMembershipId,
          toValue: membershipId
        }
      });
    });
    await this.audit.record(tenant, {
      action: membershipId ? 'ticket.assigned' : 'ticket.unassigned',
      entityType: 'ticket',
      entityId: ticketId,
      before: { assignedMembershipId: ticket.assignedMembershipId },
      after: { assignedMembershipId: membershipId }
    });
    return this.get(tenant, ticketId);
  }
}
