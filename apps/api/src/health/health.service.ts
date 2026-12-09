import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { RedisService } from '../database/redis.service';

export type CheckState = 'up' | 'down';
export interface HealthCheck {
  name: string;
  state: CheckState;
  latencyMs: number;
  detail?: string;
}
export interface HealthReport {
  status: 'ok' | 'degraded' | 'error';
  service: 'nexadesk-api';
  version: string;
  uptimeSeconds: number;
  timestamp: string;
  checks: HealthCheck[];
}

@Injectable()
export class HealthService {
  private readonly startedAt = Date.now();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly config: ConfigService
  ) {}

  liveness(): HealthReport {
    return this.base('ok', []);
  }

  async readiness(): Promise<HealthReport> {
    const timeout = this.config.get<number>('HEALTH_TIMEOUT_MS') ?? 2000;
    const checks = await Promise.all([
      this.run('database', () => this.prisma.ping(timeout)),
      this.run('redis', () => this.redis.ping(timeout))
    ]);
    const status = checks.every((check) => check.state === 'up') ? 'ok' : 'error';
    return this.base(status, checks);
  }

  private async run(name: string, probe: () => Promise<void>): Promise<HealthCheck> {
    const started = Date.now();
    try {
      await probe();
      return { name, state: 'up', latencyMs: Date.now() - started };
    } catch (error) {
      return {
        name,
        state: 'down',
        latencyMs: Date.now() - started,
        detail: (error as Error).message
      };
    }
  }

  private base(status: HealthReport['status'], checks: HealthCheck[]): HealthReport {
    return {
      status,
      service: 'nexadesk-api',
      version: process.env.npm_package_version ?? '0.1.0',
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      timestamp: new Date().toISOString(),
      checks
    };
  }
}
