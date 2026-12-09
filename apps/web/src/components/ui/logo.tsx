import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/cn';

export function LogoMark({ className }: { className?: string }): React.ReactElement {
  return (
    <svg viewBox="0 0 32 32" role="img" aria-hidden="true" className={cn('size-8', className)}>
      <rect x="1" y="1" width="30" height="30" rx="9" fill="var(--color-primary-500)" />
      <path
        d="M9.5 21.5V10.5l13 11v-11"
        stroke="var(--text-on-primary)"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      <circle cx="22.5" cy="10.5" r="2.1" fill="var(--color-primary-200)" />
    </svg>
  );
}

export function Logo({ collapsed = false }: { collapsed?: boolean }): React.ReactElement {
  const { t } = useTranslation();
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <LogoMark />
      {!collapsed && (
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="text-md font-semibold text-ink">{t('app.name')}</span>
          <span className="truncate text-xs text-ink-muted" data-testid="app-tagline">
            {t('app.tagline')}
          </span>
        </span>
      )}
    </span>
  );
}
