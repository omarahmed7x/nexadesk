import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { Construction } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Button } from '@/components/ui/button';
import { FLAT_NAV } from '@/layouts/nav-items';

export function PhasePlaceholderPage(): React.ReactElement {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const item = FLAT_NAV.find((entry) => entry.path === pathname);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-ink">{t(`nav.${item?.key ?? 'dashboard'}`)}</h1>
        <p className="text-sm text-ink-muted">{item ? t(`${item.ns}:${item.key}.subtitle`, { defaultValue: '' }) : ''}</p>
      </div>
      <Card>
        <EmptyState
          icon={<Construction className="size-5" aria-hidden="true" />}
          title={t('phase.comingSoon', { phase: t('phase.label', { phase: item?.phase ?? '2' }) })}
          body={t('phase.comingSoonBody')}
          action={
            <Button variant="secondary" onClick={() => navigate('/')}>
              {t('actions.backToDashboard')}
            </Button>
          }
        />
      </Card>
    </div>
  );
}
