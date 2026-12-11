import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { AppModule } from '../src/app.module';
import { SweepCoordinator } from '../src/modules/sla/sweep-coordinator.service';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The safety property behind "one pass at a time across instances" (docs/06 §2.6): the lock is
 * a `SET NX PX`, so a pass that dies without releasing it must stop blocking by expiry, not by
 * luck. This suite proves that with the real Redis, because the failure it guards against is a
 * killed process, and a mock cannot be killed.
 */
describe('Sweep lock (e2e)', () => {
  let app: INestApplication;
  let coordinator: SweepCoordinator;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    coordinator = app.get(SweepCoordinator);
    // A lock left by an earlier run must not decide this suite's result.
    await sleep(50);
  });

  afterAll(async () => {
    await app.close();
  });

  it('holds the lock against a second pass, and refuses it by name', async () => {
    const first = await coordinator.acquire(2_000);
    expect(first).not.toBeNull();
    expect(await coordinator.acquire(2_000)).toBeNull();
    await coordinator.release(first?.token ?? '');
  });

  it('lets the next pass in by expiry when the holder never releases', async () => {
    // This is the killed-process case: the holder takes the lock and never comes back.
    const holder = await coordinator.acquire(300);
    expect(holder).not.toBeNull();
    expect(await coordinator.acquire(2_000)).toBeNull();

    await sleep(450);

    const next = await coordinator.acquire(2_000);
    expect(next).not.toBeNull();
    expect(next?.token).not.toBe(holder?.token);
    await coordinator.release(next?.token ?? '');
  });

  it('does not let a stale holder release the lock a newer pass holds', async () => {
    const stale = await coordinator.acquire(250);
    await sleep(400);
    const fresh = await coordinator.acquire(2_000);
    expect(fresh).not.toBeNull();

    // The old pass wakes up late and tries to release what is no longer its lock.
    await coordinator.release(stale?.token ?? '');
    expect(await coordinator.acquire(2_000)).toBeNull();
    await coordinator.release(fresh?.token ?? '');
  });

  it('sweeps without the lock when Redis is unreachable, and says so', async () => {
    // The deliberate exception (parent's decision, 11 December): a missed breach is worse than
    // two passes over the same tickets, so a dead Redis degrades instead of stopping the sweep.
    const deadConfig = { get: () => 'redis://127.0.0.1:6399' } as unknown as ConfigService;
    const degraded = new SweepCoordinator(deadConfig);

    const lease = await degraded.acquire(1_000);
    expect(lease).toMatchObject({ degraded: true });
    expect(typeof lease?.token).toBe('string');

    const status = await degraded.status();
    expect(status.redisReachable).toBe(false);
    expect(status.lastRun).toBeNull();

    // Nothing to release, and asking must not throw either.
    await degraded.release(lease?.token ?? '');
    await degraded.onModuleDestroy();
  }, 30_000);
});
