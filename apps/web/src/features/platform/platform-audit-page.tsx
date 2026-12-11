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

/** The fields a platform action can touch, in the words the screen uses for them. */
const FIELD_LABELS: Record<string, string> = {
  name: 'الاسم',
  slug: 'المعرّف',
  status: 'الحالة',
  reason: 'السبب',
  key: 'المفتاح',
  maxUsers: 'حد المستخدمين',
  maxCustomers: 'حد العملاء',
  maxTicketsPerMonth: 'حد التذاكر شهريًا',
  storageLimitMb: 'حد التخزين (ميجابايت)',
  isActive: 'مُفعّلة',
  sortOrder: 'الترتيب',
  monthlyPrice: 'السعر الشهري',
  annualPrice: 'السعر السنوي',
  defaultLocale: 'اللغة الافتراضية',
  defaultTheme: 'الثيم الافتراضي',
  maintenanceMode: 'وضع الصيانة',
  maintenanceNote: 'نص الصيانة',
  securityPolicy: 'سياسة الأمان',
  mailSettings: 'إعدادات البريد',
  features: 'الميزات',
  fromName: 'اسم المُرسل',
  fromEmail: 'بريد المُرسل',
  replyTo: 'الرد إلى',
  lockMinutes: 'مدة القفل (دقيقة)',
  maxFailedLogins: 'أقصى محاولات دخول فاشلة',
  passwordMinLength: 'أقل طول لكلمة المرور',
  sessionIdleMinutes: 'مهلة الخمول (دقيقة)'
};

const isPlainObject = (input: unknown): input is Record<string, unknown> =>
  typeof input === 'object' && input !== null && !Array.isArray(input);

/**
 * The trail reads as a sentence, not as a jsonb dump: an administrator scanning the log needs
 * "suspended «Acme», reason …" and "changed the Growth plan: user limit 10 → 20". Object-valued
 * settings are opened one level and described field by field; nothing is ever stringified.
 */
function describeChange(row: AuditRow, t: (key: string, options?: Record<string, unknown>) => string): string {
  const before = row.before ?? {};
  const after = row.after ?? {};

  const label = (key: string): string => {
    const key_ = `audit.fields.${key}`;
    const translated = t(key_);
    return translated === key_ ? FIELD_LABELS[key] ?? key : translated;
  };

  const scalar = (input: unknown): string => {
    if (input === null || input === undefined) return '—';
    if (typeof input === 'boolean') return t(input ? 'audit.bool.on' : 'audit.bool.off');
    return String(input);
  };

  /** Only the fields the action reported, so an untouched setting is never shown as changed. */
  const touched = Object.keys(after).length > 0 ? Object.keys(after) : Object.keys(before);

  const describe = (key: string): string => {
    const from = before[key];
    const to = after[key];
    if (isPlainObject(from) || isPlainObject(to)) {
      const fromObject = isPlainObject(from) ? from : {};
      const toObject = isPlainObject(to) ? to : {};
      const parts = Object.keys(toObject)
        .filter((field) => !isPlainObject(toObject[field]) && !Array.isArray(toObject[field]))
        .filter((field) => JSON.stringify(fromObject[field]) !== JSON.stringify(toObject[field]))
        .map((field) =>
          fromObject[field] === undefined
            ? `${label(field)}: ${scalar(toObject[field])}`
            : `${label(field)}: ${scalar(fromObject[field])} → ${scalar(toObject[field])}`
        );
      return parts.length > 0 ? `${label(key)} (${parts.join('، ')})` : label(key);
    }
    if (Array.isArray(from) || Array.isArray(to)) return label(key);
    if (from === undefined || to === undefined) return label(key);
    return `${label(key)}: ${scalar(from)} → ${scalar(to)}`;
  };

  const fields = touched.map(describe).join(' · ');

  const name = String(after.name ?? before.name ?? after.key ?? before.key ?? '');
  switch (row.action) {
    case 'organization.suspended':
      return t('audit.change.suspended', { name, reason: scalar(after.reason) });
    case 'organization.reactivated':
      return name ? t('audit.change.reactivated', { name }) : t('audit.change.reactivatedUnknown');
    case 'plan.created':
      return t('audit.change.planCreated', { name });
    case 'plan.updated':
      return t('audit.change.planUpdated', { fields });
    case 'settings.updated':
      return t('audit.change.settingsUpdated', { fields });
    default:
      return fields || t('audit.change.generic');
  }
}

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
                    <td className="px-4 py-2.5 text-ink-muted">{describeChange(row, t)}</td>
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
