import { z } from 'zod';

/** An empty value in `.env` means "not set", not "set to the empty string". */
const optionalText = (min = 1) =>
  z.preprocess((value) => (value === '' ? undefined : value), z.string().min(min).optional());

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
  MAIL_DRIVER: z.enum(['log', 'smtp', 'resend']).default('log'),
  RESEND_API_KEY: optionalText(),
  MAIL_FROM: optionalText(3),
  MAIL_REPLY_TO: optionalText(),
  MAIL_WORKER_ENABLED: z.enum(['true', 'false']).default('true'),
  /** Resend webhook signing secret (whsec_...). Without it the webhook endpoint refuses events. */
  RESEND_WEBHOOK_SECRET: optionalText()
}).superRefine((env, ctx) => {
  // The log driver writes the whole message body, and every one of those bodies carries a
  // single-use link (verify email, invite, reset). That is a credential, and production logs
  // get shipped and retained, so the combination is refused at boot instead of trusted to
  // configuration discipline.
  // A real provider without its key or its sender would fail on the first customer's invite.
  // Refusing at boot turns that into a startup error the operator sees, not a silent outage.
  if (env.MAIL_DRIVER === 'resend') {
    if (!env.RESEND_API_KEY) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['RESEND_API_KEY'], message: 'MAIL_DRIVER=resend needs RESEND_API_KEY' });
    }
    if (!env.MAIL_FROM) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['MAIL_FROM'], message: 'MAIL_DRIVER=resend needs MAIL_FROM' });
    }
  }

  if (env.NODE_ENV === 'production' && env.MAIL_DRIVER === 'log') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['MAIL_DRIVER'],
      message:
        'MAIL_DRIVER=log writes message bodies (and the single-use links inside them) to the log. Set MAIL_DRIVER=smtp in production.'
    });
  }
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
