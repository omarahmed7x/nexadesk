import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ScrollText } from 'lucide-react';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Isolate } from '@/components/ui/isolate';
import { formatDateTime } from '@/lib/format';
import { useUiStore } from '@/stores/ui.store';
import { usePlatformSession } from './platform-session';

interface AuditRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorName: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: string;
}

const selectClass =
  'h-8 rounded-md border border-strong bg-surface-2 px-2 text-sm text-ink focus:border-primary-400 focus:outline-none';

/** What platform administration did, across every organization (docs/04 T-21). */
export function PlatformAuditPage(): React.ReactElement {
  const { t } = useTranslation('platform');
  const { request } = usePlatformSession();
  const locale = useUiStore((state) => state.locale);
  const timeZone = useUiStore((state) => state.timeZone);
  const [action, setAction] = useState('');

  const actions = useQuery({ queryKey: ['platform-audit-actions'], queryFn: () => request<string[]>('/platform/audit-logs/actions') });
  const log = useQuery({
    queryKey: ['platform-audit', action],
    queryFn: () =>
      request<{ items: AuditRow[]; total: number }>(`/platform/audit-logs?limit=100${action ? `&action=${encodeURIComponent(action)}` : ''}`)
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">{t('audit.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('audit.subtitle')}</p>
      </div>

      <Card>
        <CardHeader
          title={t('audit.title')}
          description={t('audit.count', { count: log.data?.total ?? 0 })}
          action={
            <select className={selectClass} value={action} onChange={(event) => setAction(event.target.value)}>
              <option value="">{t('audit.all')}</option>
              {(actions.data ?? []).map((code) => (
                <option key={code} value={code}>
                  {t(`audit.actions.${code}`, code)}
                </option>
              ))}
            </select>
          }
        />
        {log.isLoading ? (
          <CardBody>
            <p className="text-sm text-ink-muted">{t('loading')}</p>
          </CardBody>
        ) : !log.data || log.data.items.length === 0 ? (
          <EmptyState icon={<ScrollText className="size-5" />} title={t('audit.empty')} body={t('audit.emptyBody')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead>
                <tr className="border-b border-subtle text-xs text-ink-muted">
                  <th className="px-4 py-2 text-start font-medium">{t('audit.columns.time')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('audit.columns.actor')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('audit.columns.action')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('audit.columns.entity')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('audit.columns.change')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {log.data.items.map((row) => (
                  <tr key={row.id}>
                    <td className="whitespace-nowrap px-4 py-2.5 text-ink-muted">
                      <Isolate dir="auto">{formatDateTime(row.createdAt, locale, timeZone)}</Isolate>
                    </td>
                    <td className="px-4 py-2.5 text-ink-2">{row.actorName ?? '—'}</td>
                    <td className="px-4 py-2.5 text-ink">{t(`audit.actions.${row.action}`, row.action)}</td>
                    <td className="px-4 py-2.5 text-ink-2">{t(`audit.entities.${row.entityType}`, row.entityType)}</td>
                    <td className="px-4 py-2.5 text-ink-muted" dir="ltr">
                      {row.after ? JSON.stringify(row.after).slice(0, 120) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
