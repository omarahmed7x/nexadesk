import { validateEnv } from './env';

const base = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'dev-only-secret-value-that-is-long-enough-32'
};

describe('validateEnv', () => {
  it('refuses the log mail driver in production, because the log would hold live links', () => {
    expect(() => validateEnv({ ...base, NODE_ENV: 'production', MAIL_DRIVER: 'log' })).toThrow(/MAIL_DRIVER=log/);
  });

  it('accepts a real driver in production', () => {
    const env = validateEnv({ ...base, NODE_ENV: 'production', MAIL_DRIVER: 'smtp' });
    expect(env.MAIL_DRIVER).toBe('smtp');
  });

  it('keeps the log driver available in development and test', () => {
    expect(validateEnv({ ...base, NODE_ENV: 'development' }).MAIL_DRIVER).toBe('log');
    expect(validateEnv({ ...base, NODE_ENV: 'test' }).MAIL_DRIVER).toBe('log');
  });
});
