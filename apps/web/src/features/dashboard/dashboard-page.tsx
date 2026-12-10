import { useTranslation } from 'react-i18next';
import { CheckCircle2, Inbox, ShieldCheck, Sparkles, Timer, Users } from 'lucide-react';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { formatDate } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useUiStore } from '@/stores/ui.store';
import { SystemStatusCard } from './system-status-card';

const KPI = [
  { key: 'openTickets', icon: Inbox },
  { key: 'slaBreaches', icon: Timer },
  { key: 'firstResponse', icon: ShieldCheck },
  { key: 'csat', icon: Users }
] as const;

export function DashboardPage(): React.ReactElement {
  const { t } = useTranslation('dashboard');
  const locale = useUiStore((state) => state.locale);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold text-ink">{t('title')}</h1>
          <p className="text-sm text-ink-muted">{t('subtitle')}</p>
        </div>
        <p className="text-sm text-ink-muted"><Isolate dir="auto">{formatDate(new Date(), locale)}</Isolate></p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {KPI.map(({ key, icon: Icon }) => (
          <Card key={key}>
            <CardBody className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-sm text-ink-muted">{t(`kpi.${key}`)}</span>
                <Icon className="size-4 text-ink-muted" aria-hidden="true" />
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-semibold text-ink" aria-label={t('noData')}>
                  —
                </span>
              </div>
              <p className="text-xs text-ink-muted">{t('noDataHint')}</p>
            </CardBody>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <div className="lg:col-span-1">
          <SystemStatusCard />
        </div>
        <Card className="lg:col-span-2">
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <Sparkles className="size-4 text-ink-muted" aria-hidden="true" />
                {t('foundation.title')}
              </span>
            }
          />
          <CardBody>
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(['tokens', 'i18n', 'rtl', 'themes'] as const).map((item) => (
                <li key={item} className="flex items-start gap-2 text-sm text-ink-2">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
                  <span>{t(`foundation.${item}`)}</span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
