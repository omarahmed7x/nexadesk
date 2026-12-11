import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, Inbox, Star, Timer } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { apiGet } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useUiStore } from '@/stores/ui.store';

interface Summary {
  openTickets: number;
  averageFirstResponseMinutes: number | null;
  breachingNow: number;
  resolvedToday: number;
  byStatus: Array<{ status: string; count: number }>;
  recentActivity: Array<{
    id: string;
    ticketId: string;
    ticketNumber: string;
    subject: string;
    action: string;
    field: string | null;
    fromValue: string | null;
    toValue: string | null;
    at: string;
  }>;
  csat: { responses: number; average: number | null; satisfactionPercent: number | null };
}

const tone = (status: string): 'success' | 'warning' | 'danger' | 'neutral' =>
  status === 'resolved' || status === 'closed' ? 'success' : status === 'pending' ? 'warning' : 'neutral';

export function DashboardPage(): React.ReactElement {
  const { t } = useTranslation(['dashboard', 'tickets']);
  const locale = useUiStore((state) => state.locale);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    apiGet<Summary>('/dashboard/summary')
      .then(setSummary)
      .catch(() => setFailed(true));
  }, []);

  const duration = (minutes: number | null): string => {
    if (minutes === null) return t('dashboard:kpi.noValue');
    if (minutes < 60) return t('dashboard:kpi.minutes', { count: minutes });
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0 ? t('dashboard:kpi.hours', { count: hours }) : t('dashboard:kpi.hoursMinutes', { hours, minutes: rest });
  };

  const cards = [
    { key: 'openTickets', icon: Inbox, value: summary ? String(summary.openTickets) : '…', hint: t('dashboard:kpi.openTicketsHint') },
    { key: 'firstResponse', icon: Timer, value: summary ? duration(summary.averageFirstResponseMinutes) : '…', hint: t('dashboard:kpi.firstResponseHint') },
    { key: 'breaching', icon: AlertTriangle, value: summary ? String(summary.breachingNow) : '…', hint: t('dashboard:kpi.breachingHint') },
    { key: 'resolvedToday', icon: CheckCircle2, value: summary ? String(summary.resolvedToday) : '…', hint: t('dashboard:kpi.resolvedTodayHint') },
    {
      key: 'csat',
      icon: Star,
      // The average of the answers, and how many answers it is an average of: a 5 out of one
      // answer must not look like a 5 out of fifty.
      value: summary ? (summary.csat.average === null ? t('dashboard:kpi.noValue') : `${summary.csat.average} / 5`) : '…',
      hint: summary
        ? summary.csat.responses === 0
          ? t('dashboard:kpi.csatEmpty')
          : t('dashboard:kpi.csatHint', { count: summary.csat.responses, percent: summary.csat.satisfactionPercent })
        : t('dashboard:kpi.csatHintEmpty')
    }
  ] as const;

  const total = summary ? summary.byStatus.reduce((sum, row) => sum + row.count, 0) : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold text-ink">{t('dashboard:title')}</h1>
          <p className="text-sm text-ink-muted">{t('dashboard:subtitle')}</p>
        </div>
        <p className="text-sm text-ink-muted">
          <Isolate dir="auto">{formatDate(new Date(), locale)}</Isolate>
        </p>
      </div>

      {failed && (
        <p className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700 dark:bg-danger-900/30 dark:text-danger-200">{t('dashboard:loadFailed')}</p>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(({ key, icon: Icon, value, hint }) => (
          <Card key={key}>
            <CardBody className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-sm text-ink-muted">{t(`dashboard:kpi.${key}`)}</span>
                <Icon className="size-4 text-ink-muted" aria-hidden="true" />
              </div>
              <p className="text-2xl font-semibold text-ink">{value}</p>
              <p className="text-xs text-ink-muted">{hint}</p>
            </CardBody>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader title={t('dashboard:status.title')} />
          <CardBody className="space-y-2">
            {summary === null ? (
              <p className="text-sm text-ink-muted">…</p>
            ) : (
              summary.byStatus.map((row) => (
                <div key={row.status} className="flex items-center justify-between gap-2">
                  <Badge tone={tone(row.status)}>{t(`tickets:status.${row.status}`)}</Badge>
                  <div className="flex flex-1 items-center gap-2">
                    <div className="h-1.5 flex-1 rounded-full bg-surface-2">
                      <div className="h-1.5 rounded-full bg-primary-500" style={{ width: `${total ? Math.round((row.count / total) * 100) : 0}%` }} />
                    </div>
                    <span className="w-8 text-end text-sm text-ink-2">{row.count}</span>
                  </div>
                </div>
              ))
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title={t('dashboard:activity.title')} />
          <CardBody>
            {summary === null ? (
              <p className="text-sm text-ink-muted">…</p>
            ) : summary.recentActivity.length === 0 ? (
              <p className="text-sm text-ink-muted">{t('dashboard:activity.empty')}</p>
            ) : (
              <ul className="divide-y divide-subtle">
                {summary.recentActivity.map((row) => (
                  <li key={row.id} className="flex items-start justify-between gap-2 py-2 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="truncate text-sm text-ink">{row.subject}</p>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        <Isolate>{row.ticketNumber}</Isolate> · {t(`dashboard:activity.${row.action}`, row.action)}
                        {row.toValue ? ` · ${t(`tickets:status.${row.toValue}`, row.toValue)}` : ''}
                      </p>
                    </div>
                    <span className="shrink-0 text-xs text-ink-muted">
                      <Isolate dir="auto">{formatDateTime(row.at, locale)}</Isolate>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
