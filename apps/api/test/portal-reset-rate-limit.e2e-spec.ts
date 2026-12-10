import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

// Small limits for the test: two per address, three per client address, two-second windows.
process.env.RATE_LIMIT_PORTAL_RESET_EMAIL_MAX = '2';
process.env.RATE_LIMIT_PORTAL_RESET_EMAIL_WINDOW_SECONDS = '2';
process.env.RATE_LIMIT_PORTAL_RESET_IP_MAX = '3';
process.env.RATE_LIMIT_PORTAL_RESET_IP_WINDOW_SECONDS = '2';
process.env.RATE_LIMIT_PORTAL_RESET_CONFIRM_IP_MAX = '20';
process.env.RATE_LIMIT_PORTAL_RESET_CONFIRM_IP_WINDOW_SECONDS = '2';

import { AppModule } from '../src/app.module';
import { RedisService } from '../src/database/redis.service';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('public password reset rate limit (e2e)', () => {
  let app: INestApplication;
  const server = () => app.getHttpServer();
  const stamp = Date.now();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();

    // Start from zero: earlier specs in the same run share this Redis and this client address,
    // and their counters would otherwise make the first request here look like a flood.
    const redis = app.get(RedisService);
    await redis.ensureConnected();
    const stale = await redis.connection.keys('ratelimit:*');
    if (stale.length) await redis.connection.del(...stale);
  }, 60_000);

  afterAll(async () => {
    // Leave no counter behind: the other specs share this Redis and the same client address.
    const redis = app.get(RedisService);
    await redis.ensureConnected();
    const keys = await redis.connection.keys('ratelimit:*');
    if (keys.length) await redis.connection.del(...keys);
    await app.close();
    delete process.env.RATE_LIMIT_PORTAL_RESET_EMAIL_MAX;
    delete process.env.RATE_LIMIT_PORTAL_RESET_EMAIL_WINDOW_SECONDS;
    delete process.env.RATE_LIMIT_PORTAL_RESET_IP_MAX;
    delete process.env.RATE_LIMIT_PORTAL_RESET_IP_WINDOW_SECONDS;
    delete process.env.RATE_LIMIT_PORTAL_RESET_CONFIRM_IP_MAX;
    delete process.env.RATE_LIMIT_PORTAL_RESET_CONFIRM_IP_WINDOW_SECONDS;
  });

  it('stops a flood against one address with a 429, then lets it through again', async () => {
    const email = `flood-${stamp}@example.test`;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await request(server()).post('/api/v1/portal/password-reset').send({ email }).expect(200);
    }
    const blocked = await request(server()).post('/api/v1/portal/password-reset').send({ email }).expect(429);
    expect(JSON.stringify(blocked.body)).toContain('PORTAL_RESET_RATE_LIMITED');

    // The window is two seconds: after it passes the same address is accepted again.
    await sleep(2300);
    await request(server()).post('/api/v1/portal/password-reset').send({ email }).expect(200);
  });

  it('counts each address separately, and the client address across addresses', async () => {
    // Fresh window for this case.
    await sleep(2300);
    const first = `one-${stamp}@example.test`;
    const second = `two-${stamp}@example.test`;
    await request(server()).post('/api/v1/portal/password-reset').send({ email: first }).expect(200);
    await request(server()).post('/api/v1/portal/password-reset').send({ email: first }).expect(200);
    // A different address is not punished for the first one's flood...
    await request(server()).post('/api/v1/portal/password-reset').send({ email: second }).expect(200);
    // ...but the fourth call from this client address hits the per-address limit.
    const blocked = await request(server()).post('/api/v1/portal/password-reset').send({ email: `three-${stamp}@example.test` }).expect(429);
    expect(JSON.stringify(blocked.body)).toContain('PORTAL_RESET_RATE_LIMITED');
  });

  it('limits the confirm endpoint per client address', async () => {
    await sleep(2300);
    const results: number[] = [];
    for (let attempt = 0; attempt < 21; attempt += 1) {
      const response = await request(server())
        .post('/api/v1/portal/password-reset/confirm')
        .send({ token: 'x'.repeat(40), password: 'PortalPass!2026' });
      results.push(response.status);
    }
    expect(results).toContain(429);
    const last = await request(server())
      .post('/api/v1/portal/password-reset/confirm')
      .send({ token: 'x'.repeat(40), password: 'PortalPass!2026' })
      .expect(429);
    expect(JSON.stringify(last.body)).toContain('PORTAL_RESET_CONFIRM_RATE_LIMITED');
  });
});
