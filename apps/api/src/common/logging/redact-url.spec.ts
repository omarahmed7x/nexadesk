import { redactUrl } from './redact-url';

describe('redactUrl', () => {
  it('replaces an invite or reset token and keeps the rest of the query', () => {
    expect(redactUrl('/api/v1/portal/accept?token=abc123&lang=ar')).toBe('/api/v1/portal/accept?token=[redacted]&lang=ar');
    expect(redactUrl('/api/v1/auth/verify-email?token=abc123')).toBe('/api/v1/auth/verify-email?token=[redacted]');
  });

  it('is case-insensitive about the key and covers the other credential names', () => {
    expect(redactUrl('/x?Token=abc')).toBe('/x?Token=[redacted]');
    expect(redactUrl('/x?code=abc&signature=def')).toBe('/x?code=[redacted]&signature=[redacted]');
  });

  it('leaves a url without a query, or without sensitive keys, alone', () => {
    expect(redactUrl('/api/v1/tickets')).toBe('/api/v1/tickets');
    expect(redactUrl('/api/v1/tickets?page=2&limit=20')).toBe('/api/v1/tickets?page=2&limit=20');
    expect(redactUrl(undefined)).toBeUndefined();
  });

  it('keeps a fragment where it was', () => {
    expect(redactUrl('/x?token=abc#section')).toBe('/x?token=[redacted]#section');
  });
});
