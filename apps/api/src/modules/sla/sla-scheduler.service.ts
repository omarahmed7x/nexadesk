import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UsageNoticesService, type UsagePassResult } from '../billing/usage-notices.service';
import { SlaSweepService } from './sla-sweep.service';
import { SweepCoordinator, type SweepStatus } from './sweep-coordinator.service';

const DEFAULT_INTERVAL_SECONDS = 60;
/** Below this the sweep would run more often than a deadline can meaningfully change. */
const MIN_INTERVAL_SECONDS = 5;
const DEFAULT_MAX_PASS_MS = 20_000;
const MIN_MAX_PASS_MS = 1_000;
const MAX_MAX_PASS_MS = 300_000;
/** A pass may overrun its cap by this much before its lock can be taken by another instance. */
const LOCK_HEADROOM_MS = 15_000;

export interface TickResult {
  ran: boolean;
  reason?: 'busy' | 'locked' | 'failed';
  organizations?: number;
  breached?: number;
  truncated?: boolean;
  durationMs?: number;
  /** Plan-usage notices written in the same pass (docs/06 §3.2). */
  usageNotices?: number;
}

/**
 * Runs the SLA sweep on its own, inside the API process (docs/06 §2.6).
 *
 * What makes this a scheduled job rather than a timer:
 * - **One sweep at a time across instances.** The pass holds a Redis lock with a lease; a second
 *   instance that cannot take it skips the tick and says so.
 * - **A per-pass time cap.** The pass stops starting new organizations once the cap is spent, so
 *   a slow database cannot hold the lock forever or stretch one tick across several intervals.
 * - **Resume, not restart.** The organization it stopped at is stored as a cursor and the next
 *   pass starts after it, wrapping around, so every organization is reached even when the cap
 *   keeps tripping.
 * - **A last-run record.** When the pass finished, how long it took, how many organizations and
 *   breaches it saw, whether it was truncated, and the last failure. `GET /sla/sweep/status`
 *   reads it, so "is the scheduler working?" is a question with a real answer.
 *
 * A dedicated worker process is still the right home for this once there is more than one job;
 * the lock and the record are what make the move safe when it happens.
 */
@Injectable()
export class SlaSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SlaSchedulerService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly sweep: SlaSweepService,
    private readonly notices: UsageNoticesService,
    private readonly coordinator: SweepCoordinator,
    private readonly config: ConfigService
  ) {}

  get intervalSeconds(): number {
    const raw = Number(this.config.get<string>('SLA_SWEEP_INTERVAL_SECONDS') ?? DEFAULT_INTERVAL_SECONDS);
    if (!Number.isFinite(raw) || raw < MIN_INTERVAL_SECONDS) return DEFAULT_INTERVAL_SECONDS;
    return Math.floor(raw);
  }

  /** How long one pass may spend before it stops and hands the rest to the next pass. */
  get maxPassMs(): number {
    const raw = Number(this.config.get<string>('SLA_SWEEP_MAX_PASS_MS') ?? DEFAULT_MAX_PASS_MS);
    if (!Number.isFinite(raw) || raw < MIN_MAX_PASS_MS) return DEFAULT_MAX_PASS_MS;
    return Math.min(Math.floor(raw), MAX_MAX_PASS_MS);
  }

  onModuleInit(): void {
    // Tests call the sweep directly, so no timer runs under test.
    if (process.env.NODE_ENV === 'test') return;
    // The first pass is jittered so instances started together do not all reach for the lock
    // in the same instant.
    const firstDelayMs = Math.floor(Math.random() * this.intervalSeconds * 1000);
    const start = setTimeout(() => {
      void this.tick();
      this.timer = setInterval(() => void this.tick(), this.intervalSeconds * 1000);
      // A timer must never be the reason the process stays alive on shutdown.
      this.timer.unref?.();
    }, firstDelayMs);
    start.unref?.();
    this.logger.log(`SLA sweep every ${this.intervalSeconds}s, at most ${this.maxPassMs}ms per pass`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One pass. Never overlapping: a slow database must not stack sweeps on top of each other. */
  async tick(now: Date = new Date()): Promise<TickResult> {
    if (this.running) return { ran: false, reason: 'busy' };
    this.running = true;
    const startedAt = new Date();
    // Two capped jobs share this pass (the SLA sweep, then the plan-usage check), so the lease
    // covers both plus the headroom a slow pass may overrun its own cap by.
    const lease = await this.coordinator.acquire(this.maxPassMs * 2 + LOCK_HEADROOM_MS);
    if (!lease) {
      this.running = false;
      return { ran: false, reason: 'locked' };
    }

    try {
      const cursor = await this.coordinator.cursor();
      const result = await this.sweep.sweepAll({
        now,
        deadlineAt: startedAt.getTime() + this.maxPassMs,
        afterOrganizationId: cursor
      });
      await this.coordinator.setCursor(result.nextCursor);

      // The usage check runs after the sweep, in the pass that already holds the lock, with its
      // own cap and its own cursor: a limit crossing is a slow, per-organization read and must
      // not cost the sweep its time, and a failure here must not lose the sweep's record.
      let usage: UsagePassResult | null = null;
      try {
        usage = await this.notices.checkPass({
          now,
          deadlineAt: Date.now() + this.maxPassMs,
          afterOrganizationId: await this.coordinator.usageCursor()
        });
        await this.coordinator.setUsageCursor(usage.nextCursor);
      } catch (caught) {
        this.logger.error(`Plan usage check failed: ${(caught as Error).message}`);
      }

      const finishedAt = new Date();
      await this.coordinator.record({
        startedAt: startedAt.toISOString(),
        finishedAt: finishedAt.toISOString(),
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        organizations: result.organizations,
        checked: result.checked,
        breached: result.breached,
        truncated: result.truncated,
        resumedFrom: result.resumedFrom,
        nextCursor: result.nextCursor,
        failure: null,
        usageOrganizations: usage?.organizations ?? 0,
        usageNotices: usage?.notices ?? 0
      });

      if (result.truncated) {
        this.logger.warn(
          `SLA sweep stopped at its ${this.maxPassMs}ms cap after ${result.organizations} of ${result.totalOrganizations} organization(s); the next pass resumes after ${result.nextCursor}`
        );
      }
      if ((usage?.notices ?? 0) > 0) {
        this.logger.warn(`Plan usage check wrote ${usage?.notices} notice(s) across ${usage?.organizations} organization(s)`);
      }
      if (result.breached > 0) {
        this.logger.warn(`SLA sweep recorded ${result.breached} new breach(es) across ${result.organizations} organization(s)`);
      }
      return {
        ran: true,
        organizations: result.organizations,
        breached: result.breached,
        truncated: result.truncated,
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        usageNotices: usage?.notices ?? 0
      };
    } catch (caught) {
      const finishedAt = new Date();
      this.logger.error(`SLA sweep failed: ${(caught as Error).message}`);
      await this.coordinator.record({
        startedAt: startedAt.toISOString(),
        finishedAt: finishedAt.toISOString(),
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        organizations: 0,
        checked: 0,
        breached: 0,
        truncated: false,
        resumedFrom: null,
        nextCursor: await this.coordinator.cursor(),
        failure: (caught as Error).message,
        usageOrganizations: 0,
        usageNotices: 0
      });
      return { ran: false, reason: 'failed' };
    } finally {
      await this.coordinator.release(lease.token);
      this.running = false;
    }
  }

  /** What the scheduler has actually done, for the status endpoint and for an operator. */
  async status(): Promise<SweepStatus & { intervalSeconds: number; maxPassMs: number }> {
    return { ...(await this.coordinator.status()), intervalSeconds: this.intervalSeconds, maxPassMs: this.maxPassMs };
  }
}
