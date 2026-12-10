import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { runWithTenant, type TenantContext } from '../../database/tenant-context';
import { RealtimePublisher } from '../../gateways/realtime-publisher';
import { evaluateSla } from './sla-state';
import { isUniqueViolation } from './unique-violation';

export interface SweepResult {
  checked: number;
  breached: number;
  atRisk: number;
  met: number;
  paused: number;
}

/**
 * Moves every open SLA forward: evaluates the deadlines, records a breach once per type,
 * updates the state and tells the organization over the socket. Idempotent, so running it
 * twice in a row writes nothing new.
 */
@Injectable()
export class SlaSweepService {
  private readonly logger = new Logger(SlaSweepService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly publisher: RealtimePublisher
  ) {}

  /** One organization, inside that organization's tenant context. */
  async sweepOrganization(tenant: TenantContext, now: Date = new Date()): Promise<SweepResult> {
    const rows = await this.prisma.scoped.slaTracking.findMany({
      where: { organizationId: tenant.organizationId, resolvedAt: null },
      include: { policy: { select: { name: true } } },
      take: 500
    });

    const result: SweepResult = { checked: rows.length, breached: 0, atRisk: 0, met: 0, paused: 0 };

    for (const row of rows) {
      // A paused ticket is waiting on the customer; its clock is frozen, not running out.
      if (row.pausedAt) {
        result.paused += 1;
        continue;
      }

      const evaluation = evaluateSla(
        {
          firstResponseDueAt: row.firstResponseDueAt,
          resolutionDueAt: row.resolutionDueAt,
          firstResponseAt: row.firstResponseAt,
          resolvedAt: row.resolvedAt
        },
        now
      );

      if (evaluation.breach) {
        // The unique key on (ticket, breach type) is what makes a second sweep a no-op: the
        // insert is attempted, the duplicate is swallowed, and the count means "new breaches".
        try {
          await this.prisma.scoped.slaBreach.create({
            data: {
              organizationId: tenant.organizationId,
              ticketId: row.ticketId,
              slaTrackingId: row.id,
              breachType: evaluation.breach,
              dueAt: evaluation.dueAt ?? row.firstResponseDueAt,
              breachedAt: now,
              minutesOver: evaluation.minutesOver,
              detectedBy: 'sweep'
            }
          });
          result.breached += 1;
        } catch (caught) {
          if (!isUniqueViolation(caught)) throw caught;
        }
      } else if (evaluation.state === 'at_risk') {
        result.atRisk += 1;
      } else if (evaluation.state === 'met') {
        result.met += 1;
      }

      const changed = row.state !== evaluation.state || row.nextCheckAt?.getTime() !== evaluation.nextCheckAt?.getTime();
      if (!changed) continue;

      await this.prisma.scoped.slaTracking.update({
        where: { id: row.id },
        data: { state: evaluation.state, nextCheckAt: evaluation.nextCheckAt }
      });

      if (evaluation.state === 'at_risk' || evaluation.state === 'breached') {
        this.publisher.toOrganization(tenant.organizationId, 'sla:warning', {
          ticketId: row.ticketId,
          policyName: row.policy.name,
          state: evaluation.state,
          dueAt: evaluation.dueAt,
          minutesOver: evaluation.minutesOver
        });
      }
      this.publisher.toOrganization(tenant.organizationId, 'ticket:updated', {
        ticketId: row.ticketId,
        slaState: evaluation.state
      });
    }

    return result;
  }

  /** Every organization in turn. The job runs without a caller, so it opens a context per tenant. */
  async sweepAll(now: Date = new Date()): Promise<{ organizations: number } & SweepResult> {
    const organizations = await this.prisma.unscoped.organization.findMany({ select: { id: true }, take: 500 });
    const total: SweepResult = { checked: 0, breached: 0, atRisk: 0, met: 0, paused: 0 };

    for (const organization of organizations) {
      // A job has no user, so the context carries the organization only; row-level security
      // still applies because the tenant transaction sets the organization variable.
      const tenant: TenantContext = {
        organizationId: organization.id,
        userId: '',
        membershipId: '',
        sessionId: '',
        roleKey: 'system',
        permissions: new Set<string>()
      };
      try {
        const result = await runWithTenant(tenant, () => this.sweepOrganization(tenant, now));
        total.checked += result.checked;
        total.breached += result.breached;
        total.atRisk += result.atRisk;
        total.met += result.met;
        total.paused += result.paused;
      } catch (caught) {
        this.logger.warn(`SLA sweep failed for organization ${organization.id}: ${(caught as Error).message}`);
      }
    }

    return { organizations: organizations.length, ...total };
  }
}
