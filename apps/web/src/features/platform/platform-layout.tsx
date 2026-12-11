import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Building2, CreditCard, ScrollText, Settings, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { usePlatformSession } from './platform-session';

const ITEMS = [
  { path: '/platform/organizations', key: 'organizations', icon: Building2 },
  { path: '/platform/plans', key: 'plans', icon: CreditCard },
  { path: '/platform/settings', key: 'settings', icon: Settings },
  { path: '/platform/audit-logs', key: 'audit', icon: ScrollText }
] as const;

/**
 * Platform administration shell. Same frame, same spacing and same tokens as the organization
 * app (docs/08): a platform screen is not a different product, only a different scope.
 */
export function PlatformLayout(): React.ReactElement {
  const { t } = useTranslation('platform');
  const { user, signOut } = usePlatformSession();
  const navigate = useNavigate();

  return (
    <div className="flex min-h-dvh bg-canvas">
      <aside className="hidden w-[var(--sidebar-width)] shrink-0 flex-col border-e border-subtle bg-surface-2 lg:flex">
        <div className="flex h-[var(--topbar-height)] items-center gap-2 border-b border-subtle px-4">
          <ShieldCheck className="size-[18px] text-primary-600" aria-hidden="true" />
          <span className="text-base font-semibold text-ink">{t('app.name')}</span>
        </div>
        <nav className="flex-1 overflow-y-auto px-2 py-3">
          <div className="mb-4 px-2.5 pb-1.5 text-xs font-medium text-ink-muted">{t('nav.group')}</div>
          <ul className="space-y-0.5">
            {ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.path}>
                  <NavLink
                    to={item.path}
                    className={({ isActive }) =>
                      cn(
                        'group flex items-center gap-2.5 rounded-md px-2.5 py-2 text-base transition-colors',
                        isActive
                          ? 'bg-primary-50 font-medium text-primary-700 dark:bg-primary-900/40 dark:text-primary-100'
                          : 'text-ink-2 hover:bg-surface hover:text-ink'
                      )
                    }
                  >
                    <Icon className="size-[18px] shrink-0" strokeWidth={1.9} aria-hidden="true" />
                    <span className="flex-1 truncate">{t(`nav.${item.key}`)}</span>
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="border-t border-subtle p-2">
          <p className="px-2.5 pb-2 text-[11px] text-ink-muted">{user?.email ?? ''}</p>
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start"
            onClick={() => {
              signOut();
              navigate('/platform/login', { replace: true });
            }}
          >
            {t('nav.signOut')}
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[var(--topbar-height)] items-center justify-between border-b border-subtle bg-surface px-4">
          <span className="text-sm text-ink-muted">{t('app.subtitle')}</span>
          <span className="text-sm text-ink-2">{user?.fullName ?? ''}</span>
        </header>
        <main className="flex-1 px-3 py-4 md:px-6 md:py-5">
          <div className="mx-auto w-full max-w-[1440px]">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
