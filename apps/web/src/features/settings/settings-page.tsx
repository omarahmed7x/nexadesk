import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiGet, apiRequest } from '@/lib/api';
import { useSession } from '@/features/auth/session';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { cn } from '@/lib/cn';
import { formatDateTime } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useUiStore, type ThemeMode } from '@/stores/ui.store';

const THEMES: Array<{ mode: ThemeMode; icon: typeof Sun; key: string }> = [
  { mode: 'light', icon: Sun, key: 'theme.light' },
  { mode: 'dark', icon: Moon, key: 'theme.dark' },
  { mode: 'system', icon: Monitor, key: 'theme.system' }
];

const TIME_ZONES = ['Africa/Cairo', 'Asia/Riyadh', 'Asia/Dubai', 'Europe/London', 'UTC'];

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label
}: {
  value: T;
  options: Array<{ value: T; label: string; icon?: typeof Sun }>;
  onChange: (value: T) => void;
  label: string;
}): React.ReactElement {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-strong bg-surface-2 p-0.5">
      {options.map((option) => {
        const Icon = option.icon;
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option.value)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-sm transition-colors',
              active ? 'bg-surface text-ink shadow-xs font-medium' : 'text-ink-2 hover:text-ink'
            )}
          >
            {Icon && <Icon className="size-4" aria-hidden="true" />}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

interface SecuritySettings {
  sessionIdleMinutes: number | null;
  platformPolicy: { lockoutMinutes: number; maxFailedLogins: number; passwordMinLength: number };
}

/** The organization's security card. The idle timeout is theirs; the rest is platform policy. */
function SecurityCard(): React.ReactElement {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const security = useQuery({ queryKey: ['settings-security'], queryFn: () => apiGet<SecuritySettings>('/settings/security') });
  const [idle, setIdle] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (security.data) setIdle(security.data.sessionIdleMinutes === null ? '' : String(security.data.sessionIdleMinutes));
  }, [security.data]);

  const save = useMutation({
    mutationFn: (value: number | null) =>
      apiRequest<SecuritySettings>('/settings/security', { method: 'PATCH', body: { sessionIdleMinutes: value } }),
    onSuccess: () => {
      setNotice(t('security.saved'));
      void queryClient.invalidateQueries({ queryKey: ['settings-security'] });
    }
  });

  const policy = security.data?.platformPolicy;

  return (
    <Card>
      <CardHeader title={t('security.title')} description={t('security.body')} />
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-[220px]">
            <span className="mb-1 block text-xs font-medium text-ink-2">{t('security.idle')}</span>
            <input
              type="number"
              min={5}
              max={10080}
              className="h-8 w-full rounded-md border border-strong bg-surface-2 px-2.5 text-sm text-ink focus:border-primary-400 focus:bg-surface focus:outline-none"
              value={idle}
              onChange={(event) => setIdle(event.target.value)}
              placeholder={t('security.idlePlaceholder')}
            />
          </label>
          <Button
            variant="primary"
            size="sm"
            disabled={save.isPending || (idle !== '' && (Number(idle) < 5 || Number(idle) > 10080))}
            onClick={() => save.mutate(idle === '' ? null : Number(idle))}
          >
            {save.isPending ? t('security.saving') : t('security.save')}
          </Button>
          {security.data?.sessionIdleMinutes !== null && security.data !== undefined && (
            <Button variant="ghost" size="sm" onClick={() => save.mutate(null)} disabled={save.isPending}>
              {t('security.clear')}
            </Button>
          )}
        </div>
        {notice && <p className="rounded-md bg-success-soft px-3 py-2 text-sm text-success">{notice}</p>}
        <div className="rounded-md border border-subtle bg-surface-2 px-3 py-2">
          <p className="flex items-center gap-1.5 text-xs font-medium text-ink-2">
            <Lock className="size-3.5" aria-hidden="true" />
            {t('security.platformTitle')}
          </p>
          <ul className="mt-1 space-y-0.5 text-sm text-ink-muted">
            <li>{t('security.lockout', { count: policy?.lockoutMinutes ?? 15 })}</li>
            <li>{t('security.maxFailed', { count: policy?.maxFailedLogins ?? 5 })}</li>
            <li>{t('security.passwordLength', { count: policy?.passwordMinLength ?? 12 })}</li>
          </ul>
          <p className="mt-1 text-xs text-ink-muted">{t('security.platformNote')}</p>
        </div>
      </CardBody>
    </Card>
  );
}

export function SettingsPage(): React.ReactElement {
  const { t } = useTranslation(['settings', 'common']);
  const { can } = useSession();
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);
  const locale = useUiStore((state) => state.locale);
  const setLocale = useUiStore((state) => state.setLocale);
  const timeZone = useUiStore((state) => state.timeZone);
  const setTimeZone = useUiStore((state) => state.setTimeZone);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-ink">{t('title')}</h1>
        <p className="text-sm text-ink-muted">{t('subtitle')}</p>
      </div>

      <Card>
        <CardHeader title={t('appearance.title')} description={t('appearance.body')} />
        <CardBody className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm text-ink-2">{t('language')}</span>
            <Segmented
              label={t('language')}
              value={locale}
              onChange={setLocale}
              options={[
                { value: 'ar', label: t('common:language.ar') },
                { value: 'en', label: t('common:language.en') }
              ]}
            />
          </label>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-ink-2">{t('theme')}</span>
            <Segmented
              label={t('theme')}
              value={theme}
              onChange={setTheme}
              options={THEMES.map(({ mode, icon, key }) => ({ value: mode, label: t(`common:${key}`), icon }))}
            />
          </div>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm text-ink-2">{t('timezone')}</span>
            <select
              value={timeZone}
              onChange={(event) => setTimeZone(event.target.value)}
              className="h-9 rounded-md border border-strong bg-surface px-2 text-base text-ink"
            >
              {TIME_ZONES.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </select>
            <span className="text-xs text-ink-muted">{t('timezoneHint')}</span>
          </label>
        </CardBody>
        <CardBody className="border-t border-subtle text-sm text-ink-muted" dir="auto">
          <Isolate dir="auto">{formatDateTime(new Date(), locale, timeZone)}</Isolate>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('tokens.title')} description={t('tokens.body')} />
        <CardBody className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ['bg-primary-500', 'primary-500'],
            ['bg-primary-700', 'primary-700'],
            ['bg-success', 'success'],
            ['bg-warning', 'warning'],
            ['bg-danger', 'danger'],
            ['bg-info', 'info'],
            ['bg-surface-2', 'surface-2'],
            ['bg-elevated', 'elevated']
          ].map(([className, name]) => (
            <div key={name} className="space-y-1">
              <div className={cn('h-10 rounded-md border border-subtle', className)} />
              <p className="text-xs text-ink-muted" dir="ltr">
                {name}
              </p>
            </div>
          ))}
        </CardBody>
      </Card>

      {can('settings.security') && <SecurityCard />}
    </div>
  );
}
