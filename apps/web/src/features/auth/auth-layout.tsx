import { useTranslation } from 'react-i18next';
import { Languages, Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/ui/logo';
import { useUiStore } from '@/stores/ui.store';

/** Shared shell for the unauthenticated screens: one card, the product name, no navigation. */
export function AuthLayout({
  title,
  subtitle,
  children,
  footer
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}): React.ReactElement {
  const { t } = useTranslation();
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);
  const locale = useUiStore((state) => state.locale);
  const setLocale = useUiStore((state) => state.setLocale);
  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor;

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <div className="flex items-center justify-between px-4 py-3">
        <Logo />
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('theme.label')}
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          >
            <ThemeIcon className="size-[18px]" />
          </Button>
          <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}>
            <Languages className="size-[18px]" />
            <span className="text-sm">{locale === 'ar' ? 'EN' : 'ع'}</span>
          </Button>
        </div>
      </div>

      <div className="flex flex-1 items-center justify-center px-4 py-6">
        <div className="w-full max-w-[420px]">
          <div className="rounded-xl border border-subtle bg-surface p-5 shadow-sm md:p-6">
            <h1 className="text-lg font-semibold text-ink">{title}</h1>
            {subtitle && <p className="mt-1 text-sm text-ink-muted">{subtitle}</p>}
            <div className="mt-4">{children}</div>
          </div>
          {footer && <div className="mt-3 text-center text-sm text-ink-muted">{footer}</div>}
        </div>
      </div>
    </div>
  );
}

export function Field({
  label,
  hint,
  children
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-ink-2">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-muted">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'h-9 w-full rounded-md border border-strong bg-surface-2 px-2.5 text-base text-ink placeholder:text-ink-muted focus:border-primary-400 focus:bg-surface focus:outline-none';
