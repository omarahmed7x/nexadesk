import { absoluteLink } from './mail.provider';

describe('absoluteLink', () => {
  it('turns the path into a link a phone can open', () => {
    expect(absoluteLink('https://app.nexadesk.dev', '/portal/accept?token=abc')).toBe(
      'https://app.nexadesk.dev/portal/accept?token=abc'
    );
  });

  it('keeps the base path when APP_URL has one', () => {
    expect(absoluteLink('https://nexadesk.dev/app/', '/verify-email?token=abc')).toBe(
      'https://nexadesk.dev/app/verify-email?token=abc'
    );
  });

  it('returns the path unchanged when APP_URL cannot be parsed, instead of throwing', () => {
    expect(absoluteLink('', '/reset-password?token=abc')).toBe('/reset-password?token=abc');
  });
});
