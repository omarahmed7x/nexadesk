import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { FLAT_NAV } from './nav-items';
import { useUiStore } from '@/stores/ui.store';

export function Breadcrumbs(): React.ReactElement {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const locale = useUiStore((state) => state.locale);
  const Chevron = locale === 'ar' ? ChevronLeft : ChevronRight;
  const current = FLAT_NAV.find((item) => item.path === pathname);

  return (
    <nav aria-label="breadcrumb" className="flex items-center gap-1 text-sm text-ink-muted">
      <Link to="/" className="hover:text-ink">
        {t('breadcrumb.home')}
      </Link>
      {current && current.path !== '/' && (
        <>
          <Chevron className="size-3.5" aria-hidden="true" />
          <span className="text-ink">{t(`nav.${current.key}`)}</span>
        </>
      )}
    </nav>
  );
}
