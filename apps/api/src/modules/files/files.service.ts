import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { StorageService } from '../storage/storage.service';
import type { TenantContext } from '../../database/tenant-context';

export interface StoredFileRow {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  entityType: string | null;
  entityId: string | null;
  createdAt: Date;
}

/**
 * The file library behind the attachment screens (FIL-01, FIL-09, FIL-10).
 *
 * Two rules make this more than a table over disk:
 * - a file is only deleted when nothing points at it. An attachment row that lost its bytes would
 *   turn a working ticket into a broken download, so the answer is 409 with the reason;
 * - the storage key is a random name under the organization's folder, never the uploaded name, so
 *   two customers uploading `invoice.pdf` cannot collide and a key cannot be guessed.
 */
@Injectable()
export class FilesService {
  /** The same allow-list the attachment path uses: nothing executable, nothing that runs on open. */
  private static readonly ALLOWED = new Set([
    'image/png',
    'image/jpeg',
    'image/gif',
    'image/webp',
    'application/pdf',
    'text/plain',
    'text/csv',
    'application/zip',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ]);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService
  ) {}

  async list(tenant: TenantContext, limit: number): Promise<StoredFileRow[]> {
    const rows = await this.prisma.scoped.storedFile.findMany({
      where: { organizationId: tenant.organizationId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: limit
    });
    return rows.map((row) => ({
      id: row.id,
      originalName: row.originalName,
      mimeType: row.mimeType,
      sizeBytes: Number(row.sizeBytes),
      entityType: row.entityType,
      entityId: row.entityId,
      createdAt: row.createdAt
    }));
  }

  async upload(
    tenant: TenantContext,
    file: { originalName: string; mimeType: string; body: Buffer }
  ): Promise<StoredFileRow> {
    const mimeType = file.mimeType || 'application/octet-stream';
    if (!FilesService.ALLOWED.has(mimeType)) {
      throw new ConflictException({
        code: 'FILE_TYPE_NOT_ALLOWED',
        message: 'This file type is not accepted',
        details: { mimeType }
      });
    }
    const extension = file.originalName.includes('.') ? `.${file.originalName.split('.').pop()}` : '';
    const stored = await this.storage.put(tenant.organizationId, file.body, extension);
    const created = await this.prisma.scoped.storedFile.create({
      data: {
        organizationId: tenant.organizationId,
        ownerUserId: tenant.userId || null,
        storageDriver: stored.driver,
        storageKey: stored.key,
        originalName: file.originalName,
        mimeType,
        sizeBytes: BigInt(stored.sizeBytes),
        checksumSha256: stored.checksumSha256,
        visibility: 'organization',
        scanStatus: 'skipped',
        status: 'stored'
      }
    });
    return {
      id: created.id,
      originalName: created.originalName,
      mimeType: created.mimeType,
      sizeBytes: Number(created.sizeBytes),
      entityType: created.entityType,
      entityId: created.entityId,
      createdAt: created.createdAt
    };
  }

  async remove(tenant: TenantContext, id: string): Promise<void> {
    const file = await this.prisma.scoped.storedFile.findFirst({
      where: { id, organizationId: tenant.organizationId, deletedAt: null },
      select: { id: true }
    });
    if (!file) throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found' });

    const [ticketUse, messageUse] = await Promise.all([
      this.prisma.scoped.ticketAttachment.count({ where: { organizationId: tenant.organizationId, fileId: id } }),
      this.prisma.scoped.messageAttachment.count({ where: { organizationId: tenant.organizationId, fileId: id } })
    ]);
    if (ticketUse + messageUse > 0) {
      throw new ConflictException({
        code: 'FILE_IN_USE',
        message: 'This file is attached to a ticket or a message, so it cannot be deleted'
      });
    }

    await this.prisma.scoped.storedFile.update({ where: { id }, data: { deletedAt: new Date() } });
  }
}
