import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { runWithTenant, type TenantContext } from '../../database/tenant-context';
import { RealtimePublisher } from '../../gateways/realtime-publisher';
import { MailService } from '../mail/mail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { isUniqueViolation } from '../sla/unique-violation';
import { BillingService, type SubscriptionRow } from './billing.service';
import { planNameAr } from './plan-names';
import type { UsageState } from './usage-state';

/** The four counters a plan limits, named the way `usage_notices.limit_kind` stores them. */
export type UsageLimitKind = 'users' | 'customers' | 'tickets' | 'storage';
export type UsageNoticeLevel = 'warning' | 'critical' | 'exceeded';

const KINDS: UsageLimitKind[] = ['users', 'customers', 'tickets', 'storage'];

const KIND_AR: Record<UsageLimitKind, string> = {
  users: 'المستخدمين',
  customers: 'العملاء',
  tickets: 'تذاكر الشهر',
  storage: 'المساحة'
};

export interface UsagePassOptions {
  now?: Date;
  /** Stop before starting another organization once this epoch-ms time has passed. */
  deadlineAt?: number;
  /** Start after this organization, so a capped pass continues where the last one stopped. */
  afterOrganizationId?: string | null;
}

export interface UsageNoticeResult {
  kind: UsageLimitKind;
  level: UsageNoticeLevel;
  used: number;
  limit: number;
  percent: number;
  /** Members the in-app notice was written for. */
  recipients: number;
  /** True when the email was handed to the mail driver (the driver decides whether it leaves). */
  emailed: boolean;
}

export interface UsagePassResult {
  organizations: number;
  notices: number;
  truncated: boolean;
  nextCursor: string | null;
  totalOrganizations: number;
}

/**
 * Plan usage notices (docs/06-business-rules.md §3.2): the half of the limit work a customer
 * actually sees.
 *
 * The screen already colours the bar, but a warning nobody opens the billing page for is not a
 * warning. So when a counter crosses 80%, 95%, or goes past the limit, this writes:
 *
 * - a `usage_notices` row, which is the flag that stops the same notice being written again on
 *   every pass. Its unique key is (organization, limit, level, billing period): one notice per
 *   crossing, and a new billing period or an upgrade that recrosses starts a fresh one;
 * - a `notifications` row per owner and admin, which is what the bell renders, in the member's
 *   own language, from the i18n key and the numbers stored beside it;
 * - for critical and exceeded only, an email through the existing mail driver.
 *
 * The email is recorded, not guaranteed: this deployment has no verified sending domain, so the
 * driver writes an `email_deliveries` row and the notice row keeps `email_sent_at` or the error.
 * The in-app notice is the one that is really delivered (docs/13-email-delivery.md).
 */
@Injectable()
export class UsageNoticesService {
  private readonly logger = new Logger(UsageNoticesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
    private readonly publisher: RealtimePublisher
  ) {}

  private stateOf(subscription: SubscriptionRow, kind: UsageLimitKind): UsageState {
    switch (kind) {
      case 'users':
        return subscription.usageState.users;
      case 'customers':
        return subscription.usageState.customers;
      case 'tickets':
        return subscription.usageState.ticketsThisMonth;
      case 'storage':
        return subscription.usageState.storageMb;
    }
  }

  /** `ok` is nothing to say; `over` is its own sentence, because "95%" would be a lie at 12 of 3. */
  private levelOf(state: UsageState): UsageNoticeLevel | null {
    if (state.over) return 'exceeded';
    if (state.level === 'critical') return 'critical';
    if (state.level === 'warning') return 'warning';
    return null;
  }

  /** The owners and admins of one organization: the people a plan limit is theirs to fix. */
  private async audience(tenant: TenantContext): Promise<{ userId: string; email: string }[]> {
    const rows = await this.prisma.scoped.membership.findMany({
      where: {
        organizationId: tenant.organizationId,
        deletedAt: null,
        status: 'active',
        role: { key: { in: ['owner', 'admin'] } }
      },
      select: { userId: true, user: { select: { email: true } } }
    });
    return rows.map((row) => ({ userId: row.userId, email: row.user.email }));
  }

  /**
   * One organization, inside its tenant context. Returns what it wrote, so a test or an operator
   * can see the decision instead of inferring it from the tables.
   */
  async checkOrganization(tenant: TenantContext): Promise<UsageNoticeResult[]> {
    const subscription = await this.billing.subscription(tenant);
    if (!subscription) return [];

    const audience = await this.audience(tenant);
    if (audience.length === 0) return [];

    const organization = await this.prisma.unscoped.organization.findUnique({
      where: { id: tenant.organizationId },
      select: { name: true }
    });
    const plan = planNameAr(subscription.plan.key, subscription.plan.name);
    const written: UsageNoticeResult[] = [];

    for (const kind of KINDS) {
      const state = this.stateOf(subscription, kind);
      const level = this.levelOf(state);
      if (!level) continue;

      let noticeId: string;
      try {
        const row = await this.prisma.scoped.usageNotice.create({
          data: {
            organizationId: tenant.organizationId,
            limitKind: kind,
            level,
            periodStart: subscription.currentPeriodStart,
            used: state.used,
            limit: state.limit,
            percent: state.percent
          }
        });
        noticeId = row.id;
      } catch (caught) {
        // Already told about this crossing: the unique key is what makes a minute-by-minute
        // pass cost nothing instead of a notification per sweep.
        if (isUniqueViolation(caught)) continue;
        throw caught;
      }

      const bodyParams = { plan, used: state.used, limit: state.limit, percent: state.percent };
      const created = await this.notifications.create(tenant, {
        recipientUserIds: audience.map((member) => member.userId),
        type: 'system',
        titleKey: `notifications.usage${level.charAt(0).toUpperCase()}${level.slice(1)}.${kind}`,
        bodyParams,
        entityType: 'billing',
        entityId: subscription.id
      });
      for (const item of created) this.publisher.toUser(item.userId, 'notification:new', item.row);

      let emailed = false;
      if (level !== 'warning') {
        const subject =
          level === 'exceeded'
            ? `NexaDesk: خطة ${plan} تعدّت حد ${KIND_AR[kind]}`
            : `NexaDesk: خطة ${plan} وصلت حد ${KIND_AR[kind]}`;
        const text = this.emailBody(organization?.name ?? '', plan, kind, level, state);
        emailed = await this.send(tenant, noticeId, audience, subject, text, kind, level, subscription.currentPeriodStart);
      }

      written.push({ kind, level, used: state.used, limit: state.limit, percent: state.percent, recipients: created.length, emailed });
      this.logger.warn(
        `Plan usage ${level} for organization ${tenant.organizationId}: ${kind} ${state.used}/${state.limit} (${state.percent}%), ${created.length} member(s) told`
      );
    }

    return written;
  }

  private emailBody(organizationName: string, plan: string, kind: UsageLimitKind, level: UsageNoticeLevel, state: UsageState): string {
    const head =
      level === 'exceeded'
        ? `استهلاك ${organizationName} من ${KIND_AR[kind]} تعدّى حد خطة ${plan}: ${state.used} من ${state.limit}. الإنشاء الجديد بيترفض لحد ما تتم الترقية.`
        : `استهلاك ${organizationName} من ${KIND_AR[kind]} وصل حد خطة ${plan}: ${state.used} من ${state.limit}. عند الحد نفسه الإنشاء الجديد بيترفض.`;
    return `${head}\n\nالترقية من صفحة الاشتراك في NexaDesk.\n`;
  }

  /**
   * Hands the message to the driver once per recipient and records what the driver said. A mail
   * failure must not lose the notice: the row already exists and the in-app copy is delivered,
   * so the error is stored beside it instead of thrown.
   */
  private async send(
    tenant: TenantContext,
    noticeId: string,
    audience: { userId: string; email: string }[],
    subject: string,
    text: string,
    kind: UsageLimitKind,
    level: UsageNoticeLevel,
    periodStart: Date
  ): Promise<boolean> {
    try {
      for (const member of audience) {
        await this.mail.send({
          to: member.email,
          subject,
          text,
          template: 'usage_notice',
          dedupeKey: `usage-notice:${tenant.organizationId}:${kind}:${level}:${periodStart.toISOString()}:${member.userId}`,
          organizationId: tenant.organizationId
        });
      }
      await this.prisma.scoped.usageNotice.update({ where: { id: noticeId }, data: { emailSentAt: new Date() } });
      return true;
    } catch (caught) {
      const message = (caught as Error).message;
      this.logger.warn(`Could not hand the usage notice email to the driver: ${message}`);
      await this.prisma.scoped.usageNotice.update({ where: { id: noticeId }, data: { emailError: message.slice(0, 500) } });
      return false;
    }
  }

  /**
   * Every organization in turn, with the same shape as the SLA sweep: a deadline, a cursor to
   * resume from, and one tenant context per organization. The scheduler runs this in the pass
   * that already holds the lock (docs/06 §2.6).
   */
  async checkPass(options: UsagePassOptions = {}): Promise<UsagePassResult> {
    const all = await this.prisma.unscoped.organization.findMany({
      where: { deletedAt: null },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 500
    });
    const startAt = options.afterOrganizationId ? all.findIndex((row) => row.id === options.afterOrganizationId) + 1 : 0;
    const ordered = startAt > 0 && startAt < all.length ? [...all.slice(startAt), ...all.slice(0, startAt)] : all;

    let processed = 0;
    let notices = 0;
    let nextCursor: string | null = null;

    for (const organization of ordered) {
      if (options.deadlineAt !== undefined && processed > 0 && Date.now() >= options.deadlineAt) {
        nextCursor = ordered[processed - 1]?.id ?? null;
        break;
      }
      processed += 1;
      const tenant: TenantContext = {
        organizationId: organization.id,
        userId: '',
        membershipId: '',
        sessionId: '',
        roleKey: 'system',
        permissions: new Set<string>()
      };
      try {
        const written = await runWithTenant(tenant, () => this.checkOrganization(tenant));
        notices += written.length;
      } catch (caught) {
        // One organization's bad data must not stop the pass: the cursor moves on and the
        // next pass tries again.
        this.logger.warn(`Plan usage check failed for organization ${organization.id}: ${(caught as Error).message}`);
      }
    }

    return { organizations: processed, notices, truncated: nextCursor !== null, nextCursor, totalOrganizations: all.length };
  }
}
