import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { apiGet } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useUiStore } from '@/stores/ui.store';

interface SlaBreachRow {
  id: string;
  /** Null when the ticket was deleted: the breach stays in the log but is not a link. */
  ticketId: string | null;
  ticketNumber: string;
  subject: string;
  breachType: string;
  dueAt: string;
  breachedAt: string;
  minutesOver: number;
  detectedBy: string;
}

const inputClass =
  'h-8 w-full rounded-md border border-strong bg-surface-2 px-2.5 text-sm text-ink focus:border-primary-400 focus:bg-surface focus:outline-none';

export function SlaBreachesPage(): React.ReactElement {
  const { t } = useTranslation('sla');
  const locale = useUiStore((state) => state.locale);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const query = new URLSearchParams();
  if (from) query.set('from', new Date(`${from}T00:00:00`).toISOString());
  if (to) query.set('to', new Date(`${to}T23:59:59`).toISOString());
  const suffix = query.toString() === '' ? '' : `?${query.toString()}`;

  const breaches = useQuery({
    queryKey: ['sla', 'breaches', from, to],
    queryFn: () => apiGet<SlaBreachRow[]>(`/sla/breaches${suffix}`)
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">{t('breaches.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('breaches.subtitle')}</p>
      </div>

      <Card>
        <CardHeader title={t('breaches.tableTitle')} description={t('breaches.tableDescription')} />
        <CardBody>
          <div className="flex flex-wrap items-end gap-2">
            <label className="block text-sm">
              <span className="mb-1 block text-xs text-ink-muted">{t('breaches.from')}</span>
              <input type="date" className={`${inputClass} w-40`} value={from} onChange={(event) => setFrom(event.target.value)} />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-xs text-ink-muted">{t('breaches.to')}</span>
              <input type="date" className={`${inputClass} w-40`} value={to} onChange={(event) => setTo(event.target.value)} />
            </label>
          </div>

          {breaches.isLoading ? (
            <p className="mt-3 text-sm text-ink-muted">…</p>
          ) : breaches.data && breaches.data.length === 0 ? (
            <div className="mt-3">
              <EmptyState title={t('breaches.empty')} body={t('breaches.emptyHint')} />
            </div>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-ink-muted">
                    <th className="py-2 text-start font-medium">{t('breaches.ticket')}</th>
                    <th className="py-2 text-start font-medium">{t('breaches.type')}</th>
                    <th className="py-2 text-start font-medium">{t('breaches.due')}</th>
                    <th className="py-2 text-start font-medium">{t('breaches.breachedAt')}</th>
                    <th className="py-2 text-start font-medium">{t('breaches.minutesOver')}</th>
                    <th className="py-2 text-start font-medium">{t('breaches.detectedBy')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-subtle">
                  {(breaches.data ?? []).map((row) => (
                    <tr key={row.id}>
                      <td className="py-2">
                        {row.ticketId === null ? (
                          <span className="text-ink-muted">
                            <Isolate>{row.ticketNumber}</Isolate>
                          </span>
                        ) : (
                          <Link to={`/tickets/${row.ticketId}`} className="text-primary-600 hover:underline">
                            <Isolate>{row.ticketNumber}</Isolate>
                          </Link>
                        )}
                        <span className="ms-2 text-ink-2">{row.subject}</span>
                      </td>
                      <td className="py-2">
                        <Badge tone={row.breachType === 'resolution' ? 'danger' : 'warning'}>
                          {t(`breaches.types.${row.breachType}`, row.breachType)}
                        </Badge>
                      </td>
                      <td className="py-2 text-ink-2">
                        <Isolate dir="auto">{formatDateTime(row.dueAt, locale)}</Isolate>
                      </td>
                      <td className="py-2 text-ink-2">
                        <Isolate dir="auto">{formatDateTime(row.breachedAt, locale)}</Isolate>
                      </td>
                      <td className="py-2 text-ink-2">{row.minutesOver}</td>
                      <td className="py-2 text-ink-2">{t(`breaches.detectors.${row.detectedBy}`, row.detectedBy)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
