import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { bindBaseClient, tenantExtension } from './prisma-tenant.extension';
import { getTenantContext, runWithTenant, type TenantContext } from './tenant-context';

export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeoutError';
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error as Error);
      }
    );
  });
}

/**
 * Database access.
 *
 * - `prisma.scoped` is the client application code must use: it refuses to touch a
 *   tenant table without a tenant context and rewrites every query to the request's
 *   organization (docs/04-security.md §3.2).
 * - `prisma.unscoped` is the raw client. It exists for two things only: authentication
 *   before a tenant is known, and platform administration. Every use is commented.
 */
@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private readonly base = new PrismaClient();
  private scopedClient?: ReturnType<PrismaService['buildScopedClient']>;

  async onModuleInit(): Promise<void> {
    try {
      await this.base.$connect();
      this.logger.log('Database connected');
    } catch (error) {
      // The API must still boot so /health can report the database as down instead of
      // the process dying with no diagnosis.
      this.logger.error(`Database connection failed at boot: ${(error as Error).message}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.base.$disconnect().catch(() => undefined);
  }

  private buildScopedClient() {
    bindBaseClient(this.base);
    return this.base.$extends(tenantExtension);
  }

  get scoped(): ReturnType<PrismaService['buildScopedClient']> {
    this.scopedClient ??= this.buildScopedClient();
    return this.scopedClient;
  }

  /** Raw client. Authentication before tenancy and platform admin only. */
  get unscoped(): PrismaClient {
    return this.base;
  }

  async ping(timeoutMs: number): Promise<void> {
    await withTimeout(this.base.$queryRaw`SELECT 1`, timeoutMs, 'database ping timed out');
  }

  /**
   * Runs a callback inside a transaction whose session variables carry the tenant.
   * SET LOCAL is transaction-scoped, so a pooled connection can never hand one
   * organization's context to another request (proved by the pool-bleed test).
   */
  /**
   * `timeoutMs` exists because Prisma's default interactive transaction timeout is five seconds.
   * Registration writes a whole organization (settings, SLA policy, five role templates and their
   * grants, the owner membership) and on a loaded machine that can cross five seconds, which used
   * to surface as a 500 in the middle of a sign-up. A caller that knows its work is heavy raises
   * the limit instead of leaving the user with a failed registration.
   */
  async withTenantTransaction<T>(
    context: Pick<TenantContext, 'organizationId' | 'userId'> & { customerId?: string },
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
    options: { timeoutMs?: number } = {}
  ): Promise<T> {
    return this.base.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.organization_id', ${context.organizationId}, true)`;
      await tx.$executeRaw`SELECT set_config('app.user_id', ${context.userId}, true)`;
      await tx.$executeRaw`SELECT set_config('app.customer_id', ${context.customerId ?? ''}, true)`;
      // Queries made through the scoped client join this transaction instead of opening
      // their own, so a multi-step flow commits or rolls back as one unit.
      const current = getTenantContext();
      const scoped: TenantContext = {
        organizationId: context.organizationId,
        customerId: context.customerId,
        userId: context.userId,
        membershipId: current?.membershipId ?? '',
        sessionId: current?.sessionId ?? '',
        roleKey: current?.roleKey ?? '',
        permissions: current?.permissions ?? new Set<string>(),
        requestId: current?.requestId,
        tx
      };
      return runWithTenant(scoped, () => callback(tx));
    }, options.timeoutMs ? { timeout: options.timeoutMs } : undefined);
  }

  /**
   * Platform scope: no organization, and the transaction is marked as a platform one so the
   * platform-only policies (platform_audit_logs) let it through. Only PlatformPrismaService
   * calls this (docs/04-security.md T-21).
   */
  async withPlatformScope<T>(userId: string, callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.base.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.user_id', ${userId}, true)`;
      await tx.$executeRaw`SELECT set_config('app.platform_admin', 'on', true)`;
      return callback(tx);
    });
  }

  /**
   * User scope only: sign-in needs the memberships of one user before any organization
   * is chosen. The RLS policies allow a user to read their own rows and the roles they hold.
   */
  async withUserScope<T>(userId: string, callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.base.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.user_id', ${userId}, true)`;
      return callback(tx);
    });
  }
}
