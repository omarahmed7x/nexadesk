import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { apiGet } from '@/lib/api';

interface SlaPolicyRow {
  id: string;
  name: string;
  priority: string;
  firstResponseMinutes: number;
  resolutionMinutes: number;
  pauseOnPending: boolean;
  isActive: boolean;
  isDefault: boolean;
}

/** Minutes as the readable form the spec asks for: "1 ساعة و30 دقيقة". */
export function readableMinutes(minutes: number, t: (key: string, options?: Record<string, unknown>) => string): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return t('duration.minutes', { count: rest });
  if (rest === 0) return t('duration.hours', { count: hours });
  return t('duration.hoursMinutes', { hours, minutes: rest });
}

export function SlaPoliciesPage(): React.ReactElement {
  const { t } = useTranslation('sla');
  const policies = useQuery({ queryKey: ['sla', 'policies'], queryFn: () => apiGet<SlaPolicyRow[]>('/sla/policies') });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">{t('policies.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('policies.subtitle')}</p>
      </div>

      <Card>
        <CardHeader title={t('policies.tableTitle')} description={t('policies.tableDescription')} />
        <CardBody>
          {policies.isLoading ? (
            <p className="text-sm text-ink-muted">…</p>
          ) : policies.data && policies.data.length === 0 ? (
            <EmptyState title={t('policies.empty')} body={t('policies.emptyHint')} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-ink-muted">
                    <th className="py-2 text-start font-medium">{t('policies.name')}</th>
                    <th className="py-2 text-start font-medium">{t('policies.priority')}</th>
                    <th className="py-2 text-start font-medium">{t('policies.firstResponse')}</th>
                    <th className="py-2 text-start font-medium">{t('policies.resolution')}</th>
                    <th className="py-2 text-start font-medium">{t('policies.state')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-subtle">
                  {(policies.data ?? []).map((row) => (
                    <tr key={row.id}>
                      <td className="py-2 text-ink">
                        <Link to={`/sla/${row.id}`} className="text-primary-600 hover:underline">
                          {row.name}
                        </Link>
                        {row.isDefault && (
                          <span className="ms-2">
                            <Badge tone="neutral">{t('policies.isDefault')}</Badge>
                          </span>
                        )}
                      </td>
                      <td className="py-2 text-ink-2">{t(`tickets:priority.${row.priority}`, row.priority)}</td>
                      <td className="py-2 text-ink-2">{readableMinutes(row.firstResponseMinutes, t)}</td>
                      <td className="py-2 text-ink-2">{readableMinutes(row.resolutionMinutes, t)}</td>
                      <td className="py-2">
                        <Badge tone={row.isActive ? 'success' : 'neutral'}>
                          {row.isActive ? t('policies.active') : t('policies.inactive')}
                        </Badge>
                      </td>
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
