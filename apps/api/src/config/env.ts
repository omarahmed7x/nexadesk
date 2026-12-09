import { z } from 'zod';

/**
 * Environment contract (docs/02-architecture.md §13.4).
 * A missing or malformed variable stops the process at boot — a half-configured
 * API must never start and serve requests.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  APP_URL: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DEFAULT_LOCALE: z.enum(['ar', 'en']).default('ar'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL: z.string().default('7d'),
  COOKIE_SECURE: z.coerce.boolean().default(false),
  HEALTH_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  MAIL_DRIVER: z.enum(['log', 'smtp']).default('log')
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Invalid environment configuration:\n- ${details.join('\n- ')}`);
  }
  return parsed.data;
}

export function corsOrigins(raw: string): string[] {
  return raw.split(',').map((value) => value.trim()).filter(Boolean);
}
