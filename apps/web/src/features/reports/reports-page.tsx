import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { apiGet, downloadFile } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useSession } from '@/features/auth/session';
import { useUiStore } from '@/stores/ui.store';

interface TicketsReport {
  range: { from: string; to: string };
  created: number;
  resolved: number;
  byStatus: Array<{ status: string; count: number }>;
  byPriority: Array<{ priority: string; count: number }>;
  byDay: Array<{ day: string; created: number; resolved: number }>;
}

interface SlaReport {
  range: { from: string; to: string };
  tracked: number;
  met: number;
  breached: number;
  compliancePercent: number;
  byPriority: Array<{ priority: string; tracked: number; breached: number; compliancePercent: number }>;
  breachesByType: Array<{ breachType: string; count: number }>;
}

interface DashboardSummary {
  openTickets: number;
  resolvedToday: number;
  breachingNow: number;
  averageFirstResponseMinutes: number;
}

const inputClass =
  'h-8 rounded-md border border-strong bg-surface-2 px-2.5 text-sm text-ink focus:border-primary-400 focus:bg-surface focus:outline-none';

const TABS = ['overview', 'tickets', 'sla'] as const;
type Tab = (typeof TABS)[number];

/** Reports (docs/09-ui-spec.md §12): one screen, three views, all counted from the same window. */
export function ReportsPage(): React.ReactElement {
  const { t } = useTranslation('reports');
  const { can } = useSession();
  const locale = useUiStore((state) => state.locale);
  const location = useLocation();
  const navigate = useNavigate();
  const initial = (TABS.find((tab) => location.pathname.endsWith(`/${tab}`)) ?? 'overview') as Tab;
  const [tab, setTab] = useState<Tab>(initial);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const query = new URLSearchParams();
  if (from) query.set('from', new Date(`${from}T00:00:00`).toISOString());
  if (to) query.set('to', new Date(`${to}T23:59:59`).toISOString());
  const suffix = query.toString() === '' ? '' : `?${query.toString()}`;

  const summary = useQuery({ queryKey: ['dashboard', 'summary'], queryFn: () => apiGet<DashboardSummary>('/dashboard/summary') });
  const tickets = useQuery({
    queryKey: ['reports', 'tickets', from, to],
    queryFn: () => apiGet<TicketsReport>(`/reports/tickets${suffix}`)
  });
  const sla = useQuery({ queryKey: ['reports', 'sla', from, to], queryFn: () => apiGet<SlaReport>(`/reports/sla${suffix}`) });

  const kpi = (label: string, value: string, hint: string): React.ReactElement => (
    <Card>
      <CardBody>
        <p className="text-xs text-ink-muted">{label}</p>
        <p className="mt-1 text-2xl font-semibold text-ink">
          <Isolate>{value}</Isolate>
        </p>
        <p className="mt-1 text-xs text-ink-muted">{hint}</p>
      </CardBody>
    </Card>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">{t('title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('subtitle')}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {TABS.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => {
              setTab(item);
              navigate(item === 'overview' ? '/reports' : `/reports/${item}`);
            }}
            className={`rounded-md border px-3 py-1.5 text-sm ${
              tab === item ? 'border-primary-400 bg-surface-2 text-ink' : 'border-strong text-ink-2 hover:bg-surface-2'
            }`}
          >
            {t(`tabs.${item}`)}
          </button>
        ))}
        <span className="ms-auto flex items-center gap-2">
          <label className="text-xs text-ink-muted" htmlFor="report-from">
            {t('range.from')}
          </label>
          <input id="report-from" type="date" lang={locale} className={inputClass} value={from} onChange={(event) => setFrom(event.target.value)} />
          <label className="text-xs text-ink-muted" htmlFor="report-to">
            {t('range.to')}
          </label>
          <input id="report-to" type="date" lang={locale} className={inputClass} value={to} onChange={(event) => setTo(event.target.value)} />
          {(tab === 'tickets' || tab === 'sla') && can('reports.export') && (
            <button
              type="button"
              disabled={exporting}
              onClick={() => {
                setExportError(null);
                setExporting(true);
                downloadFile(`/reports/${tab}/export.csv${suffix}`)
                  .catch((caught: Error) => setExportError(caught.message))
                  .finally(() => setExporting(false));
              }}
              className="rounded-md border border-strong px-3 py-1.5 text-sm text-ink-2 hover:bg-surface-2 disabled:opacity-60"
            >
              {exporting ? t('export.working') : t('export.csv')}
            </button>
          )}
        </span>
      </div>

      {exportError && <p className="text-sm text-danger">{t('export.failed')}</p>}

      {tab === 'overview' && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {kpi(t('overview.open'), String(summary.data?.openTickets ?? '…'), t('overview.openHint'))}
            {kpi(t('overview.avgFirst'), String(summary.data?.averageFirstResponseMinutes ?? '…'), t('overview.avgFirstHint'))}
            {kpi(t('overview.breaching'), String(summary.data?.breachingNow ?? '…'), t('overview.breachingHint'))}
            {kpi(t('overview.resolvedToday'), String(summary.data?.resolvedToday ?? '…'), t('overview.resolvedTodayHint'))}
          </div>
          <Card>
            <CardHeader title={t('overview.rangeTitle')} description={t('overview.rangeDescription')} />
            <CardBody>
              <div className="grid gap-3 sm:grid-cols-2">
                {kpi(t('tickets.created'), String(tickets.data?.created ?? '…'), t('tickets.createdHint'))}
                {kpi(t('tickets.resolved'), String(tickets.data?.resolved ?? '…'), t('tickets.resolvedHint'))}
              </div>
            </CardBody>
          </Card>
        </>
      )}

      {tab === 'tickets' && (
        <div className="grid gap-3 lg:grid-cols-2">
          <Card>
            <CardHeader title={t('tickets.byStatus')} description={t('tickets.windowDescription')} />
            <CardBody>
              {(tickets.data?.byStatus ?? []).length === 0 ? (
                <EmptyState title={t('tickets.empty')} body={t('tickets.emptyHint')} />
              ) : (
                <ul className="divide-y divide-subtle">
                  {(tickets.data?.byStatus ?? []).map((row) => (
                    <li key={row.status} className="flex items-center justify-between gap-2 py-2 text-sm">
                      <Badge tone={row.status === 'resolved' || row.status === 'closed' ? 'success' : 'neutral'}>
                        {t(`tickets:status.${row.status}`, row.status)}
                      </Badge>
                      <span className="text-ink-2">
                        <Isolate>{row.count}</Isolate>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('tickets.byPriority')} description={t('tickets.windowDescription')} />
            <CardBody>
              <ul className="divide-y divide-subtle">
                {(tickets.data?.byPriority ?? []).map((row) => (
                  <li key={row.priority} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <span className="text-ink">{t(`tickets:priority.${row.priority}`, row.priority)}</span>
                    <span className="text-ink-2">
                      <Isolate>{row.count}</Isolate>
                    </span>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader title={t('tickets.byDay')} description={t('tickets.byDayDescription')} />
            <CardBody>
              {(tickets.data?.byDay ?? []).length === 0 ? (
                <EmptyState title={t('tickets.empty')} body={t('tickets.emptyHint')} />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-xs text-ink-muted">
                        <th className="py-2 text-start font-medium">{t('tickets.day')}</th>
                        <th className="py-2 text-start font-medium">{t('tickets.createdDay')}</th>
                        <th className="py-2 text-start font-medium">{t('tickets.resolvedDay')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-subtle">
                      {(tickets.data?.byDay ?? []).map((row) => (
                        <tr key={row.day}>
                          <td className="py-2 text-ink">
                            <Isolate dir="auto">{formatDate(row.day, locale)}</Isolate>
                          </td>
                          <td className="py-2 text-ink-2">{row.created}</td>
                          <td className="py-2 text-ink-2">{row.resolved}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
          </Card>
        </div>
      )}

      {tab === 'sla' && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {kpi(t('sla.compliance'), `${sla.data?.compliancePercent ?? '…'}%`, t('sla.complianceHint'))}
            {kpi(t('sla.tracked'), String(sla.data?.tracked ?? '…'), t('sla.trackedHint'))}
            {kpi(t('sla.met'), String(sla.data?.met ?? '…'), t('sla.metHint'))}
            {kpi(t('sla.breached'), String(sla.data?.breached ?? '…'), t('sla.breachedHint'))}
          </div>
          <Card>
            <CardHeader title={t('sla.byPriority')} description={t('tickets.windowDescription')} />
            <CardBody>
              {(sla.data?.byPriority ?? []).length === 0 ? (
                <EmptyState title={t('sla.empty')} body={t('sla.emptyHint')} />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-xs text-ink-muted">
                        <th className="py-2 text-start font-medium">{t('sla.priority')}</th>
                        <th className="py-2 text-start font-medium">{t('sla.tracked')}</th>
                        <th className="py-2 text-start font-medium">{t('sla.breached')}</th>
                        <th className="py-2 text-start font-medium">{t('sla.compliance')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-subtle">
                      {(sla.data?.byPriority ?? []).map((row) => (
                        <tr key={row.priority}>
                          <td className="py-2 text-ink">{t(`tickets:priority.${row.priority}`, row.priority)}</td>
                          <td className="py-2 text-ink-2">{row.tracked}</td>
                          <td className="py-2 text-ink-2">{row.breached}</td>
                          <td className="py-2 text-ink-2">{row.compliancePercent}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title={t('sla.breachTypes')} description={t('tickets.windowDescription')} />
            <CardBody>
              {(sla.data?.breachesByType ?? []).length === 0 ? (
                <p className="text-sm text-ink-muted">{t('sla.noBreaches')}</p>
              ) : (
                <ul className="divide-y divide-subtle">
                  {(sla.data?.breachesByType ?? []).map((row) => (
                    <li key={row.breachType} className="flex items-center justify-between gap-2 py-2 text-sm">
                      <span className="text-ink">{t(`sla:breaches.types.${row.breachType}`, row.breachType)}</span>
                      <span className="text-ink-2">
                        <Isolate>{row.count}</Isolate>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-xs text-ink-muted">
                <Link to="/sla/breaches" className="text-primary-600 hover:underline">
                  {t('sla.openBreachLog')}
                </Link>
              </p>
            </CardBody>
          </Card>
        </>
      )}
    </div>
  );
}
