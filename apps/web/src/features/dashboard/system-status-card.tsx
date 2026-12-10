import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Activity } from 'lucide-react';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { StatusDot } from '@/components/ui/status-dot';
import { Button } from '@/components/ui/button';
import { fetchHealth, type HealthReport } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useUiStore } from '@/stores/ui.store';

type CheckState = 'up' | 'down' | 'checking' | 'unknown';

export function SystemStatusCard(): React.ReactElement {
  const { t } = useTranslation(['dashboard', 'common']);
  const locale = useUiStore((state) => state.locale);
  const query = useQuery<HealthReport>({
    queryKey: ['health'],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: 30_000,
    retry: 1
  });

  const rows: Array<{ key: string; label: string; state: CheckState; latency?: number }> = [
    { key: 'api', label: t('system.api'), state: query.isPending ? 'checking' : query.isError ? 'down' : 'up' }
  ];
  const overall = query.isError ? 'down' : query.isPending ? 'checking' : query.data?.status === 'ok' ? 'up' : 'degraded';

  for (const check of query.data?.checks ?? []) {
    rows.push({
      key: check.name,
      label: check.name === 'database' ? t('system.database') : t('system.redis'),
      state: check.state,
      latency: check.latencyMs
    });
  }

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Activity className="size-4 text-ink-muted" aria-hidden="true" />
            {t('system.title')}
          </span>
        }
        description={t('system.subtitle')}
        action={
          <Badge
            tone={overall === 'down' ? 'danger' : overall === 'checking' || overall === 'degraded' ? 'warning' : 'success'}
            data-testid="health-badge"
          >
            {t(`common:status.${overall}`)}
          </Badge>
        }
      />
      <CardBody className="space-y-2.5">
        {rows.map((row) => (
          <div key={row.key} className="flex items-center justify-between gap-3 text-base">
            <span className="flex items-center gap-2 text-ink-2">
              <StatusDot state={row.state} />
              {row.label}
            </span>
            <span className="flex items-center gap-2 text-sm text-ink-muted">
              {typeof row.latency === 'number' && <span dir="ltr">{t('system.latency', { ms: row.latency })}</span>}
              <span className={row.state === 'up' ? 'text-success' : row.state === 'down' ? 'text-danger' : undefined}>
                {t(`common:status.${row.state}`)}
              </span>
            </span>
          </div>
        ))}

        {query.isError && (
          <div className="rounded-md border border-danger-soft bg-danger-soft px-3 py-2 text-sm text-danger">
            <p className="font-medium">{t('system.unreachable')}</p>
            <p className="text-danger/90">{t('system.unreachableHint')}</p>
          </div>
        )}

        <div className="flex items-center justify-between pt-1 text-xs text-ink-muted">
          <span dir="ltr">{query.data ? `v${query.data.version} · ${query.data.service}` : ''}</span>
          <Button variant="ghost" size="sm" onClick={() => void query.refetch()}>
            {t('common:actions.retry')}
          </Button>
        </div>
        {query.data && (
          <p className="text-xs text-ink-muted" dir="auto">
            <Isolate dir="auto">{formatDateTime(query.data.timestamp, locale)}</Isolate>
          </p>
        )}
      </CardBody>
    </Card>
  );
}
