import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ScrollText } from 'lucide-react';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Isolate } from '@/components/ui/isolate';
import { apiGet } from '@/lib/api';
import i18n from '@/i18n';
import { formatDateTime } from '@/lib/format';
import { useUiStore } from '@/stores/ui.store';

interface AuditRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorUserId: string | null;
  actorName: string | null;
  actorType: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: string;
}

interface AuditList {
  items: AuditRow[];
  total: number;
}

const ENTITY_TYPES = ['ticket', 'customer', 'membership', 'role', 'sla_policy', 'subscription', 'organization'] as const;

const selectClass =
  'h-8 rounded-md border border-strong bg-surface-2 px-2 text-sm text-ink focus:border-primary-400 focus:outline-none';

/** A stored enum value is an identifier; the trail shows it the way the screen it came from does. */
function valueLabel(field: string, value: string, entityType: string): string {
  if (value === 'true' || value === 'false') return i18n.t(`audit:boolean.${value}`, { defaultValue: value });
  if (field === 'status') {
    if (entityType === 'subscription') return i18n.t(`billing:status.${value}`, { defaultValue: value });
    return i18n.t(`tickets:status.${value}`, { defaultValue: value });
  }
  if (field === 'priority') return i18n.t(`tickets:priority.${value}`, { defaultValue: value });
  if (field === 'role') return i18n.t(`roles:roleNames.${value}`, { defaultValue: value });
  if (field === 'plan') return i18n.t(`billing:planNames.${value}`, { defaultValue: value });
  if (field === 'cycle') return i18n.t(`billing:subscription.${value}`, { defaultValue: value });
  return value;
}

/** What changed, written the way a person reads it: "الحالة: مفتوحة → قيد العمل". */
function describeChange(row: AuditRow, fieldLabel: (field: string) => string): string {
  const before = row.before ?? {};
  const after = row.after ?? {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const parts = keys
    .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map((key) => {
      const from = before[key] === undefined || before[key] === null ? '—' : valueLabel(key, String(before[key]), row.entityType);
      const to = after[key] === undefined || after[key] === null ? '—' : valueLabel(key, String(after[key]), row.entityType);
      return `${fieldLabel(key)}: ${from} → ${to}`;
    });
  return parts.join(' · ');
}

export function AuditLogPage(): React.ReactElement {
  const { t } = useTranslation('audit');
  const locale = useUiStore((state) => state.locale);
  const timeZone = useUiStore((state) => state.timeZone);
  const [entityType, setEntityType] = useState('');
  const [action, setAction] = useState('');

  const actions = useQuery({ queryKey: ['audit-actions'], queryFn: () => apiGet<string[]>('/audit-logs/actions') });
  const log = useQuery({
    queryKey: ['audit', entityType, action],
    queryFn: () =>
      apiGet<AuditList>(
        `/audit-logs?limit=100${entityType ? `&entityType=${entityType}` : ''}${action ? `&action=${encodeURIComponent(action)}` : ''}`
      )
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">{t('title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('subtitle')}</p>
      </div>

      <Card>
        <CardHeader
          title={t('title')}
          description={log.data ? t('count', { count: log.data.total }) : undefined}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={t('filters.entityType')}
                className={selectClass}
                value={entityType}
                onChange={(event) => setEntityType(event.target.value)}
              >
                <option value="">{t('filters.all')}</option>
                {ENTITY_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t(`entityTypes.${type}`, type)}
                  </option>
                ))}
              </select>
              <select
                aria-label={t('filters.action')}
                className={selectClass}
                value={action}
                onChange={(event) => setAction(event.target.value)}
              >
                <option value="">{t('filters.all')}</option>
                {(actions.data ?? []).map((code) => (
                  <option key={code} value={code}>
                    {t(`actions.${code}`, code)}
                  </option>
                ))}
              </select>
            </div>
          }
        />
        {log.isLoading ? (
          <CardBody>
            <p className="text-sm text-ink-muted">{t('loading')}</p>
          </CardBody>
        ) : !log.data || log.data.items.length === 0 ? (
          <EmptyState icon={<ScrollText className="size-5" />} title={t('empty')} body={t('emptyBody')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead>
                <tr className="border-b border-subtle text-xs text-ink-muted">
                  <th className="px-4 py-2 text-start font-medium">{t('columns.time')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('columns.actor')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('columns.action')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('columns.entity')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('columns.change')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {log.data.items.map((row) => (
                  <tr key={row.id}>
                    <td className="whitespace-nowrap px-4 py-2.5 text-ink-muted">
                      <Isolate dir="auto">{formatDateTime(row.createdAt, locale, timeZone)}</Isolate>
                    </td>
                    <td className="px-4 py-2.5 text-ink-2">
                      {row.actorType === 'system' ? t('system') : row.actorName ?? t('unknownActor')}
                    </td>
                    <td className="px-4 py-2.5 text-ink">{t(`actions.${row.action}`, row.action)}</td>
                    <td className="px-4 py-2.5 text-ink-2">{t(`entityTypes.${row.entityType}`, row.entityType)}</td>
                    <td className="px-4 py-2.5 text-ink-muted">
                      {describeChange(row, (field) => t(`fields.${field}`, field)) ? (
                        <Isolate dir="auto">{describeChange(row, (field) => t(`fields.${field}`, field))}</Isolate>
                      ) : (
                        t('noChange')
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
