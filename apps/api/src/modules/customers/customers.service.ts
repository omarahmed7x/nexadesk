import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { csvFilename, phoneCell, toCsv } from '../reports/csv';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EntitlementsService } from '../billing/entitlements.service';
import type { TenantContext } from '../../database/tenant-context';

export interface CustomerRow {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  companyName: string | null;
  type: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  noteCount: number;
}

export interface CustomerList {
  items: CustomerRow[];
  total: number;
}

export interface CustomerInput {
  fullName: string;
  email?: string | null;
  phone?: string | null;
  companyName?: string | null;
  type?: 'individual' | 'company';
  status?: 'active' | 'inactive' | 'blocked';
}

/**
 * Every query goes through the scoped client, so the organization always comes from the
 * request's tenant context and never from anything the caller sends. The database repeats
 * the check with row-level security.
 */
@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditService
  ) {}

  /** One `where` for the list and the CSV export, so the export cannot show more than the list. */
  private listWhere(tenant: TenantContext, query: { search?: string; status?: string }): Prisma.CustomerWhereInput {
    return {
      organizationId: tenant.organizationId,
      deletedAt: null,
      ...(query.status ? { status: query.status as Prisma.CustomerWhereInput['status'] } : {}),
      ...(query.search
        ? {
            OR: [
              { fullName: { contains: query.search, mode: 'insensitive' as const } },
              { email: { contains: query.search, mode: 'insensitive' as const } },
              { companyName: { contains: query.search, mode: 'insensitive' as const } },
              { phone: { contains: query.search } }
            ]
          }
        : {})
    };
  }

  /**
   * CRM-07: the customer list as a CSV download, through the same `where` the list uses.
   * A customer is organization data, so there is no per-member scope to apply here; the tenant
   * policy and the deleted filter are what keep another company's rows out.
   */
  async exportCsv(tenant: TenantContext, query: { search?: string; status?: string }): Promise<{ filename: string; body: string }> {
    // The file is the whole list, not the first screen of it. This used to stop at 5,000 rows and
    // say nothing, which meant a company with more customers received a truncated export and no way
    // to know. The rows are read in batches on a cursor so the memory a request needs stays bounded
    // while the file stays complete.
    const rows: { id: string; fullName: string; email: string | null; phone: string | null; companyName: string | null; type: string; status: string; createdAt: Date }[] = [];
    const BATCH = 1_000;
    let cursor: string | undefined;
    for (;;) {
      const batch = await this.prisma.scoped.customer.findMany({
        where: this.listWhere(tenant, query),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {})
      });
      rows.push(...batch);
      if (batch.length < BATCH) break;
      cursor = batch[batch.length - 1].id;
    }
    const header = ['Name', 'Email', 'Phone', 'Company', 'Type', 'Status', 'Created at'];
    return {
      filename: csvFilename('customers', new Date()),
      body: toCsv([
        header,
        ...rows.map((row) => [
          row.fullName,
          row.email,
          phoneCell(row.phone),
          row.companyName ?? '',
          row.type,
          row.status,
          row.createdAt.toISOString()
        ])
      ])
    };
  }

  async list(
    tenant: TenantContext,
    query: { search?: string; status?: string; limit: number; offset: number }
  ): Promise<CustomerList> {
    const where = this.listWhere(tenant, query);

    const [rows, total] = await Promise.all([
      this.prisma.scoped.customer.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: query.limit,
        skip: query.offset,
        include: { _count: { select: { notes: true } } }
      }),
      this.prisma.scoped.customer.count({ where })
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        fullName: row.fullName,
        email: row.email,
        phone: row.phone,
        companyName: row.companyName,
        type: row.type,
        status: row.status,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        noteCount: row._count.notes
      })),
      total
    };
  }

  async get(tenant: TenantContext, id: string): Promise<CustomerRow> {
    const row = await this.prisma.scoped.customer.findFirst({
      where: { id, organizationId: tenant.organizationId, deletedAt: null },
      include: { _count: { select: { notes: true } } }
    });
    if (!row) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' });
    return {
      id: row.id,
      fullName: row.fullName,
      email: row.email,
      phone: row.phone,
      companyName: row.companyName,
      type: row.type,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      noteCount: row._count.notes
    };
  }

  async create(tenant: TenantContext, input: CustomerInput): Promise<CustomerRow> {
    await this.entitlements.assertWithin(tenant, 'customers');
    const duplicate = input.email
      ? await this.prisma.scoped.customer.findFirst({
          where: { organizationId: tenant.organizationId, email: input.email, deletedAt: null }
        })
      : null;
    if (duplicate) {
      throw new BadRequestException({ code: 'CUSTOMER_EXISTS', message: 'That email already belongs to a customer' });
    }

    const created = await this.prisma.scoped.customer.create({
      data: {
        organizationId: tenant.organizationId,
        fullName: input.fullName,
        email: input.email ?? null,
        phone: input.phone ?? null,
        companyName: input.companyName ?? null,
        type: input.type ?? 'individual',
        status: input.status ?? 'active',
        createdByMembershipId: tenant.membershipId || null
      }
    });
    await this.audit.record(tenant, {
      action: 'customer.created',
      entityType: 'customer',
      entityId: created.id,
      after: { fullName: created.fullName, email: created.email, status: created.status }
    });
    return this.get(tenant, created.id);
  }

  async update(tenant: TenantContext, id: string, input: Partial<CustomerInput>): Promise<CustomerRow> {
    await this.get(tenant, id);
    if (input.email) {
      const duplicate = await this.prisma.scoped.customer.findFirst({
        where: { organizationId: tenant.organizationId, email: input.email, deletedAt: null, NOT: { id } }
      });
      if (duplicate) {
        throw new BadRequestException({ code: 'CUSTOMER_EXISTS', message: 'That email already belongs to a customer' });
      }
    }
    const before = await this.get(tenant, id);
    await this.prisma.scoped.customer.update({ where: { id }, data: { ...input } });
    await this.audit.record(tenant, {
      action: 'customer.updated',
      entityType: 'customer',
      entityId: id,
      before: { fullName: before.fullName, email: before.email, phone: before.phone, status: before.status },
      after: {
        fullName: input.fullName ?? before.fullName,
        email: input.email ?? before.email,
        phone: input.phone ?? before.phone,
        status: input.status ?? before.status
      }
    });
    return this.get(tenant, id);
  }

  /** Customers are soft deleted: tickets and messages keep pointing at a real row. */
  async deactivate(tenant: TenantContext, id: string): Promise<void> {
    await this.get(tenant, id);
    await this.prisma.scoped.customer.update({
      where: { id },
      data: { status: 'inactive', deletedAt: new Date() }
    });
    await this.audit.record(tenant, {
      action: 'customer.deactivated',
      entityType: 'customer',
      entityId: id,
      before: { status: 'active' },
      after: { status: 'inactive' }
    });
  }

  async listNotes(tenant: TenantContext, customerId: string) {
    await this.get(tenant, customerId);
    const notes = await this.prisma.scoped.customerNote.findMany({
      where: { customerId, organizationId: tenant.organizationId, deletedAt: null },
      orderBy: [{ isPinned: 'desc' }, { createdAt: 'desc' }]
    });
    const authorIds = [...new Set(notes.map((note) => note.authorMembershipId).filter((id): id is string => Boolean(id)))];
    const authors =
      authorIds.length === 0
        ? []
        : await this.prisma.scoped.membership.findMany({
            where: { id: { in: authorIds }, organizationId: tenant.organizationId },
            select: { id: true, user: { select: { fullName: true } } }
          });
    const authorNames = new Map(authors.map((author) => [author.id, author.user.fullName]));
    return notes.map((note) => ({
      id: note.id,
      body: note.body,
      isPinned: note.isPinned,
      authorName: note.authorMembershipId ? authorNames.get(note.authorMembershipId) ?? null : null,
      createdAt: note.createdAt
    }));
  }

  async addNote(tenant: TenantContext, customerId: string, body: string) {
    await this.get(tenant, customerId);
    const note = await this.prisma.scoped.customerNote.create({
      data: {
        organizationId: tenant.organizationId,
        customerId,
        authorMembershipId: tenant.membershipId || null,
        body
      }
    });
    return { id: note.id, body: note.body, isPinned: note.isPinned, createdAt: note.createdAt };
  }
}
