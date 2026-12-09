/** @jest-environment jsdom */
import { applyDocumentPreferences, resolveDark } from './ui.store';

describe('document preferences', () => {
  beforeEach(() => {
    document.documentElement.className = '';
    document.documentElement.removeAttribute('dir');
    document.documentElement.removeAttribute('lang');
  });

  it('switches direction with the locale', () => {
    applyDocumentPreferences('light', 'ar');
    expect(document.documentElement.getAttribute('dir')).toBe('rtl');
    expect(document.documentElement.getAttribute('lang')).toBe('ar');
    applyDocumentPreferences('light', 'en');
    expect(document.documentElement.getAttribute('dir')).toBe('ltr');
    expect(document.documentElement.getAttribute('lang')).toBe('en');
  });

  it('applies the dark class only for the dark theme', () => {
    applyDocumentPreferences('dark', 'ar');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    applyDocumentPreferences('light', 'ar');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('resolves the system theme against the media query', () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false
    })) as unknown as typeof window.matchMedia;
    expect(resolveDark('system')).toBe(true);
    expect(resolveDark('light')).toBe(false);
    window.matchMedia = original;
  });
});
