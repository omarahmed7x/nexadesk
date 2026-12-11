import type { ConfigService } from '@nestjs/config';
import { SlaSchedulerService } from './sla-scheduler.service';
import type { UsageNoticesService } from '../billing/usage-notices.service';
import type { SlaSweepService, SweepPassOptions } from './sla-sweep.service';
import type { SweepCoordinator, SweepRunRecord } from './sweep-coordinator.service';

function configFrom(env: Record<string, string | undefined>): ConfigService {
  return { get: (key: string) => env[key] } as unknown as ConfigService;
}

interface Harness {
  scheduler: SlaSchedulerService;
  calls: SweepPassOptions[];
  usageCalls: Array<{ deadlineAt?: number; afterOrganizationId?: string | null }>;
  records: SweepRunRecord[];
  cursors: Array<string | null>;
  released: string[];
}

function harness(options: {
  env?: Record<string, string | undefined>;
  sweepResult?: Record<string, unknown>;
  lock?: { token: string; degraded: boolean } | null;
  cursor?: string | null;
  fail?: Error;
  usageFail?: Error;
  usageNotices?: number;
} = {}): Harness {
  const calls: SweepPassOptions[] = [];
  const records: SweepRunRecord[] = [];
  const cursors: Array<string | null> = [];
  const released: string[] = [];
  const usageCalls: Array<{ deadlineAt?: number; afterOrganizationId?: string | null }> = [];
  const notices = {
    checkPass: async (passOptions: { deadlineAt?: number; afterOrganizationId?: string | null } = {}) => {
      usageCalls.push(passOptions);
      if (options.usageFail) throw options.usageFail;
      return {
        organizations: 1,
        notices: options.usageNotices ?? 0,
        truncated: false,
        nextCursor: null,
        totalOrganizations: 1
      };
    }
  } as unknown as UsageNoticesService;
  const sweep = {
    sweepAll: async (passOptions: SweepPassOptions = {}) => {
      calls.push(passOptions);
      if (options.fail) throw options.fail;
      return {
        organizations: 2,
        checked: 5,
        breached: 1,
        atRisk: 0,
        met: 0,
        paused: 0,
        truncated: false,
        resumedFrom: passOptions.afterOrganizationId ?? null,
        nextCursor: null,
        totalOrganizations: 2,
        ...(options.sweepResult ?? {})
      };
    }
  } as unknown as SlaSweepService;
  const coordinator = {
    acquire: async () => (options.lock === undefined ? { token: 'lock-1', degraded: false } : options.lock),
    release: async (token: string) => {
      released.push(token);
    },
    record: async (record: SweepRunRecord) => {
      records.push(record);
    },
    cursor: async () => options.cursor ?? null,
    setCursor: async (id: string | null) => {
      cursors.push(id);
    },
    usageCursor: async () => null,
    setUsageCursor: async () => undefined,
    status: async () => ({
      lastRun: records.at(-1) ?? null,
      cursor: options.cursor ?? null,
      lockHeld: false,
      lockTtlMs: null,
      redisReachable: true
    })
  } as unknown as SweepCoordinator;
  return {
    scheduler: new SlaSchedulerService(sweep, notices, coordinator, configFrom(options.env ?? {})),
    calls,
    usageCalls,
    records,
    cursors,
    released
  };
}

describe('SlaSchedulerService', () => {
  it('defaults to a minute and ignores values that would sweep too often', () => {
    expect(harness().scheduler.intervalSeconds).toBe(60);
    expect(harness({ env: { SLA_SWEEP_INTERVAL_SECONDS: '1' } }).scheduler.intervalSeconds).toBe(60);
    expect(harness({ env: { SLA_SWEEP_INTERVAL_SECONDS: 'not-a-number' } }).scheduler.intervalSeconds).toBe(60);
    expect(harness({ env: { SLA_SWEEP_INTERVAL_SECONDS: '30' } }).scheduler.intervalSeconds).toBe(30);
  });

  it('caps a pass at 20s by default and refuses a cap too small to be useful', () => {
    expect(harness().scheduler.maxPassMs).toBe(20_000);
    expect(harness({ env: { SLA_SWEEP_MAX_PASS_MS: '200' } }).scheduler.maxPassMs).toBe(20_000);
    expect(harness({ env: { SLA_SWEEP_MAX_PASS_MS: '5000' } }).scheduler.maxPassMs).toBe(5_000);
    expect(harness({ env: { SLA_SWEEP_MAX_PASS_MS: '9999999' } }).scheduler.maxPassMs).toBe(300_000);
  });

  it('sweeps once, stores the run record and releases the lock', async () => {
    const { scheduler, calls, records, released } = harness();
    const result = await scheduler.tick(new Date('2026-12-10T09:00:00.000Z'));
    expect(result.ran).toBe(true);
    expect(result.breached).toBe(1);
    expect(calls).toHaveLength(1);
    expect(records).toHaveLength(1);
    expect(records[0]?.breached).toBe(1);
    expect(records[0]?.failure).toBeNull();
    expect(released).toEqual(['lock-1']);
  });

  it('gives the pass a deadline instead of letting it run unbounded', async () => {
    const { scheduler, calls } = harness();
    const before = Date.now();
    await scheduler.tick();
    const deadline = calls[0]?.deadlineAt ?? 0;
    expect(deadline).toBeGreaterThanOrEqual(before + 20_000 - 50);
    expect(deadline).toBeLessThanOrEqual(Date.now() + 20_000 + 50);
  });

  it('skips the tick when another instance holds the lock', async () => {
    const { scheduler, calls, records } = harness({ lock: null });
    expect(await scheduler.tick()).toEqual({ ran: false, reason: 'locked' });
    expect(calls).toHaveLength(0);
    expect(records).toHaveLength(0);
  });

  it('does not stack a second sweep on top of a slow one', async () => {
    let release: (value: unknown) => void = () => undefined;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const sweep = {
      sweepAll: async () => {
        await gate;
        return {
          organizations: 1,
          checked: 1,
          breached: 0,
          atRisk: 0,
          met: 0,
          paused: 0,
          truncated: false,
          resumedFrom: null,
          nextCursor: null,
          totalOrganizations: 1
        };
      }
    } as unknown as SlaSweepService;
    const coordinator = {
      acquire: async () => ({ token: 'lock-1', degraded: false }),
      release: async () => undefined,
      record: async () => undefined,
      cursor: async () => null,
      setCursor: async () => undefined,
      usageCursor: async () => null,
      setUsageCursor: async () => undefined,
      status: async () => ({ lastRun: null, cursor: null, usageCursor: null, lockHeld: true, lockTtlMs: 1, redisReachable: true })
    } as unknown as SweepCoordinator;
    const notices = { checkPass: async () => ({ organizations: 0, notices: 0, truncated: false, nextCursor: null, totalOrganizations: 0 }) } as unknown as UsageNoticesService;
    const scheduler = new SlaSchedulerService(sweep, notices, coordinator, configFrom({}));

    const first = scheduler.tick();
    expect(await scheduler.tick()).toEqual({ ran: false, reason: 'busy' });
    release(undefined);
    expect((await first).ran).toBe(true);
  });

  it('resumes after the stored cursor and keeps the new one', async () => {
    const { scheduler, calls, cursors } = harness({ cursor: 'org-7', sweepResult: { truncated: true, nextCursor: 'org-9' } });
    const result = await scheduler.tick();
    expect(calls[0]?.afterOrganizationId).toBe('org-7');
    expect(cursors).toEqual(['org-9']);
    expect(result.truncated).toBe(true);
  });

  it('clears the cursor when a pass reaches the end of the list', async () => {
    const { scheduler, cursors } = harness({ cursor: 'org-7' });
    await scheduler.tick();
    expect(cursors).toEqual([null]);
  });

  it('records a failure, releases the lock and reports it', async () => {
    const { scheduler, records, released } = harness({ fail: new Error('database is down') });
    expect(await scheduler.tick()).toEqual({ ran: false, reason: 'failed' });
    expect(records[0]?.failure).toBe('database is down');
    expect(released).toEqual(['lock-1']);
  });

  it('reports the last run with the pass limits', async () => {
    const { scheduler } = harness({ env: { SLA_SWEEP_INTERVAL_SECONDS: '30', SLA_SWEEP_MAX_PASS_MS: '5000' } });
    await scheduler.tick();
    const status = await scheduler.status();
    expect(status.intervalSeconds).toBe(30);
    expect(status.maxPassMs).toBe(5_000);
    expect(status.lastRun?.organizations).toBe(2);
    expect(status.redisReachable).toBe(true);
  });
});
