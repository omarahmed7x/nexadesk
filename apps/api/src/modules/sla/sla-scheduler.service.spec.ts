import { SlaSchedulerService } from './sla-scheduler.service';
import type { SlaSweepService } from './sla-sweep.service';

function schedulerWith(result: { organizations: number; breached: number } = { organizations: 2, breached: 1 }) {
  const calls: Date[] = [];
  const sweep = {
    sweepAll: async (now: Date) => {
      calls.push(now);
      return { organizations: result.organizations, checked: 5, breached: result.breached, atRisk: 0, met: 0, paused: 0 };
    }
  } as unknown as SlaSweepService;
  return { scheduler: new SlaSchedulerService(sweep), calls };
}

describe('SlaSchedulerService', () => {
  const originalInterval = process.env.SLA_SWEEP_INTERVAL_SECONDS;
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    if (originalInterval === undefined) delete process.env.SLA_SWEEP_INTERVAL_SECONDS;
    else process.env.SLA_SWEEP_INTERVAL_SECONDS = originalInterval;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  });

  it('defaults to a minute and ignores values that would sweep too often', () => {
    delete process.env.SLA_SWEEP_INTERVAL_SECONDS;
    expect(schedulerWith().scheduler.intervalSeconds).toBe(60);
    process.env.SLA_SWEEP_INTERVAL_SECONDS = '1';
    expect(schedulerWith().scheduler.intervalSeconds).toBe(60);
    process.env.SLA_SWEEP_INTERVAL_SECONDS = 'not-a-number';
    expect(schedulerWith().scheduler.intervalSeconds).toBe(60);
    process.env.SLA_SWEEP_INTERVAL_SECONDS = '30';
    expect(schedulerWith().scheduler.intervalSeconds).toBe(30);
  });

  it('sweeps every organization once per tick and reports the new breaches', async () => {
    const { scheduler, calls } = schedulerWith({ organizations: 3, breached: 2 });
    const result = await scheduler.tick(new Date('2026-12-10T09:00:00.000Z'));
    expect(result).toEqual({ ran: true, organizations: 3, breached: 2 });
    expect(calls).toHaveLength(1);
  });

  it('does not stack a second sweep on top of a slow one', async () => {
    let release: (value: unknown) => void = () => undefined;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const sweep = {
      sweepAll: async () => {
        await gate;
        return { organizations: 1, checked: 1, breached: 0, atRisk: 0, met: 0, paused: 0 };
      }
    } as unknown as SlaSweepService;
    const scheduler = new SlaSchedulerService(sweep);

    const first = scheduler.tick();
    expect(await scheduler.tick()).toEqual({ ran: false });
    release(undefined);
    expect((await first).ran).toBe(true);
  });

  it('keeps a failed sweep from killing the process or the next tick', async () => {
    let attempts = 0;
    const sweep = {
      sweepAll: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('database is down');
        return { organizations: 1, checked: 1, breached: 0, atRisk: 0, met: 0, paused: 0 };
      }
    } as unknown as SlaSweepService;
    const scheduler = new SlaSchedulerService(sweep);

    expect(await scheduler.tick()).toEqual({ ran: false });
    expect((await scheduler.tick()).ran).toBe(true);
  });

  it('starts no timer under test', () => {
    process.env.NODE_ENV = 'test';
    const { scheduler } = schedulerWith();
    const spy = jest.spyOn(global, 'setInterval');
    scheduler.onModuleInit();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
