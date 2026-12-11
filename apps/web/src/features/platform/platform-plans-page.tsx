import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard } from 'lucide-react';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { usePlatformSession } from './platform-session';

interface PlanRow {
  id: string;
  key: string;
  name: string;
  description: string;
  monthlyPrice: string;
  annualPrice: string;
  maxUsers: number;
  maxCustomers: number;
  maxTicketsPerMonth: number;
  storageLimitMb: number;
  isActive: boolean;
  subscriptionCount: number;
}

const inputClass =
  'h-8 w-24 rounded-md border border-strong bg-surface-2 px-2 text-sm text-ink focus:border-primary-400 focus:outline-none';

/** The plans and the limits every organization on them lives inside (docs/07 §3.10). */
export function PlatformPlansPage(): React.ReactElement {
  const { t } = useTranslation('platform');
  const { request } = usePlatformSession();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Record<string, Partial<PlanRow>>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [includeInactive, setIncludeInactive] = useState(false);

  const plans = useQuery({
    queryKey: ['platform-plans', includeInactive],
    queryFn: () => request<PlanRow[]>(`/platform/plans${includeInactive ? '?includeInactive=true' : ''}`)
  });

  const change = (id: string, field: keyof PlanRow, value: number): void => {
    setEditing((current) => ({ ...current, [id]: { ...current[id], [field]: value } }));
  };

  const save = async (row: PlanRow): Promise<void> => {
    const patch = editing[row.id];
    if (!patch) return;
    setSavingId(row.id);
    try {
      await request(`/platform/plans/${row.id}`, { method: 'PATCH', body: JSON.stringify(patch) });
      setEditing((current) => {
        const next = { ...current };
        delete next[row.id];
        return next;
      });
      await queryClient.invalidateQueries({ queryKey: ['platform-plans'] });
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-ink">{t('plans.title')}</h1>
          <p className="mt-1 text-sm text-ink-muted">{t('plans.subtitle')}</p>
        </div>
        <label className="flex items-center gap-1.5 text-xs text-ink-2">
          <input type="checkbox" checked={includeInactive} onChange={(event) => setIncludeInactive(event.target.checked)} />
          {t('plans.includeInactive')}
        </label>
      </div>

      {plans.isLoading ? (
        <Card>
          <CardBody>
            <p className="text-sm text-ink-muted">{t('loading')}</p>
          </CardBody>
        </Card>
      ) : !plans.data || plans.data.length === 0 ? (
        <Card>
          <EmptyState icon={<CreditCard className="size-5" />} title={t('plans.empty')} body={t('plans.emptyBody')} />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {plans.data.map((row) => {
            const patch = editing[row.id] ?? {};
            const value = (field: keyof PlanRow): number => (patch[field] as number | undefined) ?? (row[field] as number);
            return (
              <Card key={row.id}>
                <CardHeader
                  title={
                    <span className="flex items-center gap-2">
                      {t(`plans.names.${row.key}`, row.name)}
                      {!row.isActive && <Badge tone="neutral">{t('plans.inactive')}</Badge>}
                    </span>
                  }
                  description={t('plans.subscribers', { count: row.subscriptionCount })}
                />
                <CardBody className="space-y-2 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-ink-2">{t('plans.fields.maxUsers')}</span>
                    <input className={inputClass} type="number" min={1} value={value('maxUsers')} onChange={(event) => change(row.id, 'maxUsers', Number(event.target.value))} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-ink-2">{t('plans.fields.maxCustomers')}</span>
                    <input className={inputClass} type="number" min={0} value={value('maxCustomers')} onChange={(event) => change(row.id, 'maxCustomers', Number(event.target.value))} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-ink-2">{t('plans.fields.maxTicketsPerMonth')}</span>
                    <input className={inputClass} type="number" min={0} value={value('maxTicketsPerMonth')} onChange={(event) => change(row.id, 'maxTicketsPerMonth', Number(event.target.value))} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-ink-2">{t('plans.fields.storageLimitMb')}</span>
                    <input className={inputClass} type="number" min={0} value={value('storageLimitMb')} onChange={(event) => change(row.id, 'storageLimitMb', Number(event.target.value))} />
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-xs text-ink-muted" dir="ltr">
                      {row.monthlyPrice} / {row.annualPrice}
                    </span>
                    <Button size="sm" disabled={!patch || savingId === row.id} onClick={() => void save(row)}>
                      {savingId === row.id ? t('saving') : t('save')}
                    </Button>
                  </div>
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
