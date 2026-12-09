import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Locale } from '@/i18n';

export type ThemeMode = 'light' | 'dark' | 'system';

interface UiState {
  theme: ThemeMode;
  locale: Locale;
  sidebarCollapsed: boolean;
  timeZone: string;
  setTheme: (theme: ThemeMode) => void;
  setLocale: (locale: Locale) => void;
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setTimeZone: (timeZone: string) => void;
}

const systemPrefersDark = (): boolean =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;

export const resolveDark = (theme: ThemeMode): boolean =>
  theme === 'dark' || (theme === 'system' && systemPrefersDark());

/** Applies direction, language and theme to <html>. Direction is a document-level fact, not a per-component one. */
export function applyDocumentPreferences(theme: ThemeMode, locale: Locale): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const dark = resolveDark(theme);
  root.classList.toggle('dark', dark);
  root.classList.toggle('light', !dark);
  root.setAttribute('lang', locale);
  root.setAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  root.style.colorScheme = dark ? 'dark' : 'light';
}

/**
 * Deep links can pin the interface state, e.g. /?lang=en&theme=dark.
 * Support and QA use it to hand someone the exact view they are talking about.
 */
export function applyUrlOverrides(): void {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  const lang = params.get('lang');
  const theme = params.get('theme');
  const patch: Partial<UiState> = {};
  if (lang === 'ar' || lang === 'en') patch.locale = lang;
  if (theme === 'light' || theme === 'dark' || theme === 'system') patch.theme = theme;
  if (Object.keys(patch).length > 0) useUiStore.setState(patch);
}

export const useUiStore = create<UiState>()(
  persist(
    (set, get) => ({
      theme: 'system',
      locale: 'ar',
      sidebarCollapsed: false,
      timeZone: 'Africa/Cairo',
      setTheme: (theme) => {
        set({ theme });
        applyDocumentPreferences(theme, get().locale);
      },
      setLocale: (locale) => {
        set({ locale });
        applyDocumentPreferences(get().theme, locale);
        document.dispatchEvent(new CustomEvent('nexadesk:locale', { detail: locale }));
      },
      toggleSidebar: () => set({ sidebarCollapsed: !get().sidebarCollapsed }),
      setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
      setTimeZone: (timeZone) => set({ timeZone })
    }),
    {
      name: 'nexadesk.ui',
      partialize: (state) => ({
        theme: state.theme,
        locale: state.locale,
        sidebarCollapsed: state.sidebarCollapsed,
        timeZone: state.timeZone
      }),
      onRehydrateStorage: () => (state) => {
        if (state) applyDocumentPreferences(state.theme, state.locale);
      }
    }
  )
);
