import { resolveLocale } from './locale';
import { resolveTheme } from './theme';

describe('resolveLocale', () => {
  it('prefers the user locale', () => {
    expect(resolveLocale({ userLocale: 'en', organizationLocale: 'ar', platformLocale: 'ar' })).toBe('en');
  });
  it('falls back to the organization locale', () => {
    expect(resolveLocale({ organizationLocale: 'en', platformLocale: 'ar' })).toBe('en');
  });
  it('falls back to Arabic when nothing is valid', () => {
    expect(resolveLocale({ userLocale: 'fr', organizationLocale: null })).toBe('ar');
  });
});

describe('resolveTheme', () => {
  it('follows the system preference only for the system theme', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});
