import { useTranslation } from 'react-i18next';
import { Languages, LogOut, Monitor, Moon, Sun } from 'lucide-react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/ui/logo';
import { useUiStore } from '@/stores/ui.store';
import { usePortalSession } from './portal-session';

/** The customer's shell: no team menu, no internal links, just their tickets and their details. */
export function PortalLayout(): React.ReactElement {
  const { t } = useTranslation('portal');
  const navigate = useNavigate();
  const { me, signOut } = usePortalSession();
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);
  const locale = useUiStore((state) => state.locale);
  const setLocale = useUiStore((state) => state.setLocale);
  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor;

  const signOutNow = async (): Promise<void> => {
    await signOut();
    navigate('/portal/login', { replace: true });
  };

  const linkClass = ({ isActive }: { isActive: boolean }): string =>
    `rounded-lg px-3 py-1.5 text-sm ${isActive ? 'bg-primary-50 font-medium text-primary-700 dark:bg-primary-900/40 dark:text-primary-200' : 'text-ink-muted hover:bg-surface-muted'}`;

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="border-b border-subtle bg-surface">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-4">
            <Logo />
            <nav className="hidden items-center gap-1 sm:flex">
              <NavLink to="/portal" end className={linkClass}>
                {t('nav.tickets')}
              </NavLink>
              <NavLink to="/portal/help" className={linkClass}>
                {t('nav.help')}
              </NavLink>
              <NavLink to="/portal/profile" className={linkClass}>
                {t('nav.profile')}
              </NavLink>
            </nav>
          </div>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" aria-label={t('common:theme.label')} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
              <ThemeIcon className="size-[18px]" />
            </Button>
            <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}>
              <Languages className="size-[18px]" />
              <span className="text-sm">{locale === 'ar' ? 'EN' : 'ع'}</span>
            </Button>
            <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => void signOutNow()}>
              <LogOut className="size-[18px]" />
              <span className="hidden text-sm sm:inline">{t('nav.logout')}</span>
            </Button>
          </div>
        </div>
        <div className="mx-auto flex max-w-5xl items-center gap-2 border-t border-subtle px-4 py-2 sm:hidden">
          <NavLink to="/portal" end className={linkClass}>
            {t('nav.tickets')}
          </NavLink>
          <NavLink to="/portal/help" className={linkClass}>
            {t('nav.help')}
          </NavLink>
          <NavLink to="/portal/profile" className={linkClass}>
            {t('nav.profile')}
          </NavLink>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-5">
        {me?.organization && (
          <p className="mb-3 text-xs text-ink-muted">
            {me.organization.name}
            {me.customer ? ` · ${me.customer.fullName}` : ''}
          </p>
        )}
        <Outlet />
      </main>
      <footer className="border-t border-subtle px-4 py-3 text-center text-xs text-ink-muted">
        <Link to="/portal" className="hover:underline">
          NexaDesk
        </Link>
      </footer>
    </div>
  );
}
