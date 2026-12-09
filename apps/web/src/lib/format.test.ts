import { formatDate, formatNumber, formatRelative } from './format';

describe('format helpers', () => {
  it('uses Western Arabic digits in Arabic, as the design system specifies', () => {
    expect(formatNumber(1234.5, 'ar')).toBe('1,234.5');
    expect(formatNumber(1234.5, 'en')).toBe('1,234.5');
  });

  it('formats the same instant in each locale', () => {
    const date = new Date('2026-12-09T12:00:00Z');
    expect(formatDate(date, 'en', 'UTC')).toBe('9 Dec 2026');
    expect(formatDate(date, 'ar', 'UTC')).toMatch(/2026/);
  });

  it('formats a relative time in the requested locale', () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    expect(formatRelative(twoHoursAgo, 'en')).toBe('2 hours ago');
  });
});
