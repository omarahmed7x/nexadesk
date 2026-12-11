import { Injectable, Logger } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';

/**
 * The only door to cross-tenant data (docs/04-security.md T-21).
 *
 * `PrismaService.unscoped` exists for authentication and platform administration; this service
 * is the second use, and it is confined to the `platform-admin` module. Reads go through the
 * raw client because there is no tenant to scope them to. Writes go through
 * `withOrganization`, which opens a transaction carrying the target organization, so the row
 * lands inside that tenant's policies and its own audit trail records the change.
 */
@Injectable()
export class PlatformPrismaService {
  private readonly logger = new Logger(PlatformPrismaService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Raw client: platform reads span every organization by definition. */
  get db(): PrismaClient {
    return this.prisma.unscoped;
  }

  /**
   * A write that belongs to the platform itself (the platform audit trail, a plan's limits):
   * no tenant, marked as a platform transaction so the platform-only policy lets it through.
   */
  async withPlatform<T>(userId: string, callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.withPlatformScope(userId, callback);
  }

  /** A write aimed at one organization, with that organization's RLS context and audit trail. */
  async withOrganization<T>(
    organizationId: string,
    userId: string,
    callback: (tx: Prisma.TransactionClient) => Promise<T>
  ): Promise<T> {
    this.logger.log(`platform write: organization ${organizationId} by user ${userId}`);
    return this.prisma.withTenantTransaction({ organizationId, userId }, callback);
  }
}
