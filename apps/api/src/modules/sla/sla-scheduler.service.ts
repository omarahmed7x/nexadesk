import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { SlaSweepService } from './sla-sweep.service';

const DEFAULT_INTERVAL_SECONDS = 60;
/** Below this the sweep would run more often than a deadline can meaningfully change. */
const MIN_INTERVAL_SECONDS = 5;

/**
 * Runs the sweep on its own, inside the API process.
 *
 * A dedicated worker process would be the right home for this once there is more than one job;
 * until then one interval per API instance is enough because the sweep is idempotent: two
 * instances sweeping the same organization write the same breach row once, thanks to
 * unique(ticket_id, breach_type).
 */
@Injectable()
export class SlaSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SlaSchedulerService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly sweep: SlaSweepService) {}

  get intervalSeconds(): number {
    const raw = Number(process.env.SLA_SWEEP_INTERVAL_SECONDS ?? DEFAULT_INTERVAL_SECONDS);
    if (!Number.isFinite(raw) || raw < MIN_INTERVAL_SECONDS) return DEFAULT_INTERVAL_SECONDS;
    return Math.floor(raw);
  }

  onModuleInit(): void {
    // Tests call the sweep directly, so no timer runs under test.
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), this.intervalSeconds * 1000);
    // A timer must never be the reason the process stays alive on shutdown.
    this.timer.unref?.();
    this.logger.log(`SLA sweep every ${this.intervalSeconds}s`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One pass. Never overlapping: a slow database must not stack sweeps on top of each other. */
  async tick(now: Date = new Date()): Promise<{ ran: boolean; organizations?: number; breached?: number }> {
    if (this.running) return { ran: false };
    this.running = true;
    try {
      const result = await this.sweep.sweepAll(now);
      if (result.breached > 0) {
        this.logger.warn(
          `SLA sweep recorded ${result.breached} new breach(es) across ${result.organizations} organization(s)`
        );
      }
      return { ran: true, organizations: result.organizations, breached: result.breached };
    } catch (caught) {
      this.logger.error(`SLA sweep failed: ${(caught as Error).message}`);
      return { ran: false };
    } finally {
      this.running = false;
    }
  }
}
