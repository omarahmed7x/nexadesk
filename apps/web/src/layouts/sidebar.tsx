import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Logo } from '@/components/ui/logo';
import { Badge } from '@/components/ui/badge';
import { useUiStore } from '@/stores/ui.store';
import { NAV_GROUPS } from './nav-items';

export function Sidebar({ onNavigate }: { onNavigate?: () => void }): React.ReactElement {
  const { t } = useTranslation();
  const collapsed = useUiStore((state) => state.sidebarCollapsed);
  const toggleSidebar = useUiStore((state) => state.toggleSidebar);

  return (
    <aside
      aria-label={t('app.name')}
      className={cn(
        'flex h-full flex-col border-e border-subtle bg-surface-2 transition-[width] duration-200',
        collapsed ? 'w-[var(--sidebar-width-collapsed)]' : 'w-[var(--sidebar-width)]'
      )}
    >
      <div className={cn('flex h-[var(--topbar-height)] items-center border-b border-subtle', collapsed ? 'justify-center px-2' : 'px-4')}>
        <Logo collapsed={collapsed} />
      </div>

      <nav className="flex-1 overflow-y-auto px-2 py-3">
        {NAV_GROUPS.map((group) => (
          <div key={group.key} className="mb-4 last:mb-0">
            {!collapsed && (
              <div className="px-2.5 pb-1.5 text-xs font-medium text-ink-muted">{t(`nav.group.${group.key}`)}</div>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.path}>
                    <NavLink
                      to={item.path}
                      end={item.path === '/'}
                      onClick={onNavigate}
                      title={collapsed ? t(`nav.${item.key}`) : undefined}
                      className={({ isActive }) =>
                        cn(
                          'group flex items-center gap-2.5 rounded-md px-2.5 py-2 text-base transition-colors',
                          collapsed && 'justify-center px-0',
                          isActive
                            ? 'bg-primary-50 font-medium text-primary-700 dark:bg-primary-900/40 dark:text-primary-100'
                            : 'text-ink-2 hover:bg-surface hover:text-ink'
                        )
                      }
                    >
                      <Icon className="size-[18px] shrink-0" strokeWidth={1.9} aria-hidden="true" />
                      {!collapsed && <span className="flex-1 truncate">{t(`nav.${item.key}`)}</span>}
                      {!collapsed && item.phase && (
                        <Badge tone="neutral" className="shrink-0 text-[10px] px-1.5">
                          {t('phase.label', { phase: item.phase })}
                        </Badge>
                      )}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-subtle p-2">
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label={collapsed ? t('actions.expand') : t('actions.collapse')}
          className={cn(
            'flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-sm text-ink-muted transition-colors hover:bg-surface hover:text-ink',
            collapsed && 'justify-center px-0'
          )}
        >
          {collapsed ? <PanelLeftOpen className="size-[18px]" /> : <PanelLeftClose className="size-[18px]" />}
          {!collapsed && <span>{t('actions.collapse')}</span>}
        </button>
        {!collapsed && (
          <p className="px-2.5 pt-1 text-[11px] text-ink-muted">{t('footer.version', { version: '0.1.0' })}</p>
        )}
      </div>
    </aside>
  );
}
