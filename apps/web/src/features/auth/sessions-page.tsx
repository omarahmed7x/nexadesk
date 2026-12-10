import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Monitor } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { apiGet, apiRequest } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useUiStore } from '@/stores/ui.store';

interface SessionRow {
  id: string;
  organizationId: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
}

export function SessionsPage(): React.ReactElement {
  const { t } = useTranslation('auth');
  const locale = useUiStore((state) => state.locale);
  const timeZone = useUiStore((state) => state.timeZone);
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({ queryKey: ['auth', 'sessions'], queryFn: () => apiGet<SessionRow[]>('/auth/sessions') });
  const revoke = useMutation({
    mutationFn: (id: string) => apiRequest(`/auth/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] })
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">{t('sessions.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('sessions.subtitle')}</p>
      </div>

      <Card>
        <CardHeader title={t('sessions.active')} description={t('sessions.activeBody')} />
        {isLoading ? (
          <CardBody>
            <p className="text-sm text-ink-muted">{t('sessions.loading')}</p>
          </CardBody>
        ) : !data || data.length === 0 ? (
          <EmptyState icon={<Monitor className="size-5" />} title={t('sessions.empty')} body={t('sessions.emptyBody')} />
        ) : (
          <ul className="divide-y divide-subtle">
            {data.map((session) => (
              <li key={session.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">{session.userAgent ?? t('sessions.unknownDevice')}</p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    {session.ip ?? '—'} · {t('sessions.lastUsed')}{' '}
                    {session.lastUsedAt ? <Isolate dir="auto">{formatDateTime(session.lastUsedAt, locale, timeZone)}</Isolate> : t('sessions.neverUsed')}
                  </p>
                </div>
                <Badge tone="neutral"><Isolate dir="auto">{formatDateTime(session.createdAt, locale, timeZone)}</Isolate></Badge>
                <Button variant="secondary" size="sm" onClick={() => revoke.mutate(session.id)} disabled={revoke.isPending}>
                  {t('sessions.revoke')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
