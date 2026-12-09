export const LOCALES = ['ar', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'ar';

export const LOCALE_DIRECTION: Record<Locale, 'rtl' | 'ltr'> = {
  ar: 'rtl',
  en: 'ltr'
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/** Fallback order for a user's interface language: user -> organization -> platform -> ar (decision C-13). */
export function resolveLocale(input: {
  userLocale?: string | null;
  organizationLocale?: string | null;
  platformLocale?: string | null;
}): Locale {
  return (
    [input.userLocale, input.organizationLocale, input.platformLocale].find(isLocale) ?? DEFAULT_LOCALE
  );
}
