import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Info, X } from 'lucide-react';
import { Sidebar } from './sidebar';
import { TopBar } from './topbar';
import { Breadcrumbs } from './breadcrumbs';

export function AppLayout(): React.ReactElement {
  const { t } = useTranslation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [bannerVisible, setBannerVisible] = useState(true);
  const { pathname } = useLocation();

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  return (
    <div className="flex min-h-dvh bg-canvas">
      <div className="hidden lg:block">
        <div className="sticky top-0 h-dvh">
          <Sidebar />
        </div>
      </div>

      {mobileOpen && (
        <div className="fixed inset-0 z-30 lg:hidden">
          <div className="absolute inset-0 bg-neutral-900/40" onClick={() => setMobileOpen(false)} aria-hidden="true" />
          <div className="absolute inset-y-0 start-0 shadow-xl">
            <Sidebar onNavigate={() => setMobileOpen(false)} />
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onOpenMenu={() => setMobileOpen(true)} />
        <main className="flex-1 px-3 py-4 md:px-6 md:py-5">
          <div className="mx-auto w-full max-w-[1440px]">
            <div className="mb-4 flex flex-col gap-2">
              <Breadcrumbs />
              {bannerVisible && (
                <div className="flex items-start gap-2 rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-700 dark:border-primary-700 dark:bg-primary-900/30 dark:text-primary-100">
                  <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <p className="flex-1">
                    <span className="font-medium">{t('preview.title')}</span> — {t('preview.body')}
                  </p>
                  <button
                    type="button"
                    onClick={() => setBannerVisible(false)}
                    aria-label={t('actions.close')}
                    className="rounded p-0.5 hover:bg-primary-100 dark:hover:bg-primary-900/50"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              )}
            </div>
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
