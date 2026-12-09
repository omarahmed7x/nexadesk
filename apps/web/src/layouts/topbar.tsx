import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Bell, Building2, Check, Languages, Menu, Monitor, Moon, Search, Sun, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Dropdown, MenuItem, MenuLabel } from '@/components/ui/dropdown';
import { cn } from '@/lib/cn';
import { useUiStore, type ThemeMode } from '@/stores/ui.store';
import { useSession } from '@/features/auth/session';
import { FLAT_NAV } from './nav-items';

const THEMES: Array<{ mode: ThemeMode; icon: typeof Sun; key: string }> = [
  { mode: 'light', icon: Sun, key: 'theme.light' },
  { mode: 'dark', icon: Moon, key: 'theme.dark' },
  { mode: 'system', icon: Monitor, key: 'theme.system' }
];

export function TopBar({ onOpenMenu }: { onOpenMenu: () => void }): React.ReactElement {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);
  const locale = useUiStore((state) => state.locale);
  const setLocale = useUiStore((state) => state.setLocale);
  const [query, setQuery] = useState('');
  const { user, signOut } = useSession();

  const results = query.trim()
    ? FLAT_NAV.filter((item) => t(`nav.${item.key}`).toLowerCase().includes(query.trim().toLowerCase()))
    : [];

  return (
    <header className="sticky top-0 z-10 flex h-[var(--topbar-height)] items-center gap-2 border-b border-subtle bg-surface px-3 md:px-4">
      <Button variant="ghost" size="icon" className="lg:hidden" onClick={onOpenMenu} aria-label={t('nav.dashboard')}>
        <Menu className="size-[18px]" />
      </Button>

      <div className="relative hidden max-w-sm flex-1 md:block">
        <Search className="pointer-events-none absolute inset-y-0 start-2.5 my-auto size-4 text-ink-muted" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('actions.search')}
          aria-label={t('actions.search')}
          className="h-9 w-full rounded-md border border-strong bg-surface-2 ps-8 pe-3 text-base text-ink placeholder:text-ink-muted focus:border-primary-400 focus:bg-surface focus:outline-none"
        />
        {query.trim() && (
          <div className="absolute top-[calc(100%+4px)] z-20 w-full rounded-lg border border-subtle bg-elevated p-1 shadow-lg">
            {results.length === 0 ? (
              <p className="px-2.5 py-2 text-sm text-ink-muted">{t('dashboard.noData')}</p>
            ) : (
              results.map((item) => (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => {
                    navigate(item.path);
                    setQuery('');
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-start text-base text-ink-2 hover:bg-surface-2"
                >
                  <item.icon className="size-4 text-ink-muted" />
                  {t(`nav.${item.key}`)}
                </button>
              ))
            )}
          </div>
        )}
      </div>

      <div className="ms-auto flex items-center gap-1">
        <Dropdown
          trigger={({ toggle, id }) => (
            <Button variant="ghost" size="sm" onClick={toggle} aria-haspopup="menu" aria-expanded={false} id={id} className="gap-1.5">
              <Building2 className="size-4" />
              <span className="hidden max-w-[180px] truncate sm:inline text-sm">{user?.organization.name ?? t('org.placeholder')}</span>
              <span className="sm:hidden">—</span>
            </Button>
          )}
        >
          {() => (
            <>
              <MenuLabel>{t('org.switch')}</MenuLabel>
              <MenuItem disabled>{t('user.rolePlaceholder')}</MenuItem>
            </>
          )}
        </Dropdown>

        <Dropdown
          trigger={({ toggle, id }) => (
            <Button variant="ghost" size="icon" onClick={toggle} id={id} aria-label={t('actions.notifications')} aria-haspopup="menu">
              <Bell className="size-[18px]" />
            </Button>
          )}
        >
          {() => (
            <div className="w-64 p-2">
              <div className="flex items-center justify-between pb-1">
                <span className="text-sm font-medium text-ink">{t('notifications.title')}</span>
                <Badge tone="neutral">0</Badge>
              </div>
              <p className="pt-1 text-sm text-ink-muted">{t('notifications.empty')}</p>
              <p className="pt-1 text-xs text-ink-muted">{t('notifications.emptyBody')}</p>
            </div>
          )}
        </Dropdown>

        <Dropdown
          trigger={({ toggle, id }) => (
            <Button variant="ghost" size="icon" onClick={toggle} id={id} aria-label={t('theme.label')} aria-haspopup="menu">
              {theme === 'dark' ? <Moon className="size-[18px]" /> : theme === 'light' ? <Sun className="size-[18px]" /> : <Monitor className="size-[18px]" />}
            </Button>
          )}
        >
          {({ close }) => (
            <>
              <MenuLabel>{t('theme.label')}</MenuLabel>
              {THEMES.map(({ mode, icon: Icon, key }) => (
                <MenuItem
                  key={mode}
                  active={theme === mode}
                  icon={<Icon className="size-4 text-ink-muted" />}
                  onSelect={() => {
                    setTheme(mode);
                    close();
                  }}
                >
                  {t(key)}
                </MenuItem>
              ))}
            </>
          )}
        </Dropdown>

        <Button
          variant="ghost"
          size="sm"
          onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
          aria-label={t('language.label')}
          className="gap-1.5"
        >
          <Languages className="size-[18px]" />
          <span className="text-sm">{locale === 'ar' ? 'EN' : 'ع'}</span>
        </Button>

        <Dropdown
          align="end"
          trigger={({ toggle, id }) => (
            <button
              type="button"
              id={id}
              onClick={toggle}
              aria-haspopup="menu"
              className={cn('ms-1 flex items-center gap-2 rounded-md p-1 hover:bg-surface-2')}
              aria-label={t('actions.profile')}
            >
              <Avatar name={user?.fullName ?? t('user.guest')} size="sm" />
            </button>
          )}
        >
          {({ close }) => (
            <>
              <div className="px-2.5 py-2">
                <p className="text-sm font-medium text-ink">{user?.fullName ?? t('user.guest')}</p>
                <p className="max-w-[220px] truncate text-xs text-ink-muted">{user?.email ?? ''}</p>
                <p className="mt-0.5 text-xs text-ink-muted">{user?.membership.roleKey ?? t('user.rolePlaceholder')}</p>
              </div>
              <div className="my-1 h-px bg-subtle" />
              <MenuItem
                icon={<UserRound className="size-4 text-ink-muted" />}
                onSelect={() => {
                  close();
                  navigate('/sessions');
                }}
              >
                {t('nav.sessions')}
              </MenuItem>
              <MenuItem
                icon={<Check className="size-4 text-ink-muted" />}
                onSelect={() => {
                  close();
                  void signOut();
                }}
              >
                {t('actions.signOut')}
              </MenuItem>
            </>
          )}
        </Dropdown>
      </div>
    </header>
  );
}
