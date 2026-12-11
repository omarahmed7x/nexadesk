import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2 } from 'lucide-react';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { formatDateTime } from '@/lib/format';
import { useUiStore } from '@/stores/ui.store';
import { usePlatformSession } from './platform-session';

interface OrganizationRow {
  id: string;
  name: string;
  slug: string;
  status: string;
  createdAt: string;
  suspendedAt: string | null;
  suspendedReason: string | null;
  counts: { members: number; customers: number; tickets: number };
  plan: string | null;
  subscriptionStatus: string | null;
}

const selectClass =
  'h-8 rounded-md border border-strong bg-surface-2 px-2 text-sm text-ink focus:border-primary-400 focus:outline-none';

/** Every organization, across tenants: the one screen that is allowed to look at all of them. */
export function PlatformOrganizationsPage(): React.ReactElement {
  const { t } = useTranslation('platform');
  const { request } = usePlatformSession();
  const queryClient = useQueryClient();
  const locale = useUiStore((state) => state.locale);
  const timeZone = useUiStore((state) => state.timeZone);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [includeTest, setIncludeTest] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const organizations = useQuery({
    queryKey: ['platform-organizations', search, status, includeTest],
    queryFn: () =>
      request<{ items: OrganizationRow[]; total: number }>(
        `/platform/organizations?limit=100${search ? `&search=${encodeURIComponent(search)}` : ''}${status ? `&status=${status}` : ''}${includeTest ? '&includeTest=true' : ''}`
      )
  });

  const act = async (id: string, action: 'suspend' | 'reactivate'): Promise<void> => {
    setBusyId(id);
    try {
      if (action === 'suspend') {
        await request(`/platform/organizations/${id}/suspend`, {
          method: 'POST',
          body: JSON.stringify({ reason: t('organizations.suspendReason') })
        });
      } else {
        await request(`/platform/organizations/${id}/reactivate`, { method: 'POST' });
      }
      await queryClient.invalidateQueries({ queryKey: ['platform-organizations'] });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">{t('organizations.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('organizations.subtitle')}</p>
      </div>

      <Card>
        <CardHeader
          title={t('organizations.title')}
          description={t('organizations.count', { count: organizations.data?.total ?? 0 })}
          action={
            <div className="flex items-center gap-2">
              <input
                className={selectClass}
                placeholder={t('organizations.search')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <select className={selectClass} value={status} onChange={(event) => setStatus(event.target.value)}>
                <option value="">{t('organizations.allStatuses')}</option>
                <option value="active">{t('organizations.status.active')}</option>
                <option value="suspended">{t('organizations.status.suspended')}</option>
              </select>
              <label className="flex items-center gap-1.5 text-xs text-ink-2">
                <input type="checkbox" checked={includeTest} onChange={(event) => setIncludeTest(event.target.checked)} />
                {t('organizations.includeTest')}
              </label>
            </div>
          }
        />
        {organizations.isLoading ? (
          <CardBody>
            <p className="text-sm text-ink-muted">{t('loading')}</p>
          </CardBody>
        ) : !organizations.data || organizations.data.items.length === 0 ? (
          <EmptyState icon={<Building2 className="size-5" />} title={t('organizations.empty')} body={t('organizations.emptyBody')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead>
                <tr className="border-b border-subtle text-xs text-ink-muted">
                  <th className="px-4 py-2 text-start font-medium">{t('organizations.columns.name')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('organizations.columns.status')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('organizations.columns.plan')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('organizations.columns.members')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('organizations.columns.tickets')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('organizations.columns.created')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('organizations.columns.action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {organizations.data.items.map((row) => (
                  <tr key={row.id}>
                    <td className="px-4 py-2.5 text-ink">
                      <span className="block">{row.name}</span>
                      <span className="block text-xs text-ink-muted" dir="ltr">
                        {row.slug}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge tone={row.status === 'active' ? 'success' : 'warning'}>
                        {t(`organizations.status.${row.status}`, row.status)}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-ink-2">{row.plan ? t(`plans.names.${row.plan}`, row.plan) : '—'}</td>
                    <td className="px-4 py-2.5 text-ink-2">{row.counts.members}</td>
                    <td className="px-4 py-2.5 text-ink-2">{row.counts.tickets}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-ink-muted">{formatDateTime(row.createdAt, locale, timeZone)}</td>
                    <td className="px-4 py-2.5">
                      {row.status === 'active' ? (
                        <Button variant="secondary" size="sm" disabled={busyId === row.id} onClick={() => void act(row.id, 'suspend')}>
                          {t('organizations.suspend')}
                        </Button>
                      ) : (
                        <Button variant="secondary" size="sm" disabled={busyId === row.id} onClick={() => void act(row.id, 'reactivate')}>
                          {t('organizations.reactivate')}
                        </Button>
                      )}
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
