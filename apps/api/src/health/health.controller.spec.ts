import { HttpStatus } from '@nestjs/common';
import type { Response } from 'express';
import { HealthController } from './health.controller';
import type { HealthReport } from './health.service';

function fakeResponse(): Response & { statusCode?: number } {
  const res = {
    statusCode: 0,
    status(code: number) {
      res.statusCode = code;
      return res as unknown as Response;
    }
  };
  return res as unknown as Response & { statusCode?: number };
}

const okReport: HealthReport = {
  status: 'ok',
  service: 'nexadesk-api',
  version: '0.1.0',
  uptimeSeconds: 3,
  timestamp: new Date().toISOString(),
  checks: [
    { name: 'database', state: 'up', latencyMs: 4 },
    { name: 'redis', state: 'up', latencyMs: 1 }
  ]
};

const downReport: HealthReport = {
  ...okReport,
  status: 'error',
  checks: [
    { name: 'database', state: 'down', latencyMs: 2000, detail: 'database ping timed out' },
    { name: 'redis', state: 'down', latencyMs: 2000, detail: 'redis ping timed out' }
  ]
};

describe('HealthController', () => {
  it('reports liveness without touching dependencies', () => {
    const service = { liveness: jest.fn(() => ({ ...okReport, checks: [] })), readiness: jest.fn() };
    const controller = new HealthController(service as never);
    const res = fakeResponse();
    const report = controller.live(res);
    expect(report.status).toBe('ok');
    expect(res.statusCode).toBe(HttpStatus.OK);
    expect(service.readiness).not.toHaveBeenCalled();
  });

  it('returns 200 when every dependency is up', async () => {
    const service = { liveness: jest.fn(), readiness: jest.fn(async () => okReport) };
    const controller = new HealthController(service as never);
    const res = fakeResponse();
    await controller.ready(res);
    expect(res.statusCode).toBe(HttpStatus.OK);
  });

  it('returns 503 when a dependency is down, and says which one', async () => {
    const service = { liveness: jest.fn(), readiness: jest.fn(async () => downReport) };
    const controller = new HealthController(service as never);
    const res = fakeResponse();
    const report = await controller.ready(res);
    expect(res.statusCode).toBe(HttpStatus.SERVICE_UNAVAILABLE);
    expect(report.checks.filter((check) => check.state === 'down').map((check) => check.name)).toEqual([
      'database',
      'redis'
    ]);
  });
});
