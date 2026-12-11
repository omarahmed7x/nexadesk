import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { usePlatformSession } from './platform-session';

interface Settings {
  defaultLocale: string;
  defaultTheme: string;
  maintenanceMode: boolean;
  maintenanceNote: string | null;
  securityPolicy: { passwordMinLength: number; maxFailedLogins: number; lockMinutes: number; sessionIdleMinutes: number };
  mailSettings: { fromName: string; fromEmail: string; replyTo: string | null };
  updatedAt: string;
}

const inputClass =
  'h-9 w-full rounded-md border border-strong bg-surface-2 px-3 text-sm text-ink focus:border-primary-400 focus:outline-none';

/** The platform settings the product actually honours (docs/03, docs/07 §3.10). */
export function PlatformSettingsPage(): React.ReactElement {
  const { t } = useTranslation('platform');
  const { request } = usePlatformSession();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Settings | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  const settings = useQuery({ queryKey: ['platform-settings'], queryFn: () => request<Settings>('/platform/settings') });
  useEffect(() => {
    if (settings.data) setDraft(settings.data);
  }, [settings.data]);

  const save = async (): Promise<void> => {
    if (!draft) return;
    setSaving(true);
    setSaved(false);
    try {
      await request('/platform/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          defaultLocale: draft.defaultLocale,
          defaultTheme: draft.defaultTheme,
          maintenanceMode: draft.maintenanceMode,
          maintenanceNote: draft.maintenanceNote,
          securityPolicy: draft.securityPolicy,
          mailSettings: draft.mailSettings
        })
      });
      setSaved(true);
      await queryClient.invalidateQueries({ queryKey: ['platform-settings'] });
    } finally {
      setSaving(false);
    }
  };

  if (!draft) {
    return (
      <Card>
        <CardBody>
          <p className="text-sm text-ink-muted">{t('loading')}</p>
        </CardBody>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">{t('settings.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('settings.subtitle')}</p>
      </div>

      <Card>
        <CardHeader title={t('settings.defaults')} />
        <CardBody className="grid gap-3 md:grid-cols-2">
          <label className="block text-sm text-ink-2">
            {t('settings.defaultLocale')}
            <select className={`${inputClass} mt-1`} value={draft.defaultLocale} onChange={(event) => setDraft({ ...draft, defaultLocale: event.target.value })}>
              <option value="ar">العربية</option>
              <option value="en">English</option>
            </select>
          </label>
          <label className="block text-sm text-ink-2">
            {t('settings.defaultTheme')}
            <select className={`${inputClass} mt-1`} value={draft.defaultTheme} onChange={(event) => setDraft({ ...draft, defaultTheme: event.target.value })}>
              <option value="system">{t('settings.theme.system')}</option>
              <option value="light">{t('settings.theme.light')}</option>
              <option value="dark">{t('settings.theme.dark')}</option>
            </select>
          </label>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('settings.maintenance')} description={t('settings.maintenanceHint')} />
        <CardBody className="space-y-3">
          <label className="flex items-center gap-2 text-sm text-ink-2">
            <input type="checkbox" checked={draft.maintenanceMode} onChange={(event) => setDraft({ ...draft, maintenanceMode: event.target.checked })} />
            {t('settings.maintenanceMode')}
          </label>
          <label className="block text-sm text-ink-2">
            {t('settings.maintenanceNote')}
            <input className={`${inputClass} mt-1`} value={draft.maintenanceNote ?? ''} onChange={(event) => setDraft({ ...draft, maintenanceNote: event.target.value })} />
          </label>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('settings.security')} />
        <CardBody className="grid gap-3 md:grid-cols-4">
          {(
            [
              ['passwordMinLength', 'settings.passwordMinLength'],
              ['maxFailedLogins', 'settings.maxFailedLogins'],
              ['lockMinutes', 'settings.lockMinutes'],
              ['sessionIdleMinutes', 'settings.sessionIdleMinutes']
            ] as const
          ).map(([field, label]) => (
            <label key={field} className="block text-sm text-ink-2">
              {t(label)}
              <input
                className={`${inputClass} mt-1`}
                type="number"
                value={draft.securityPolicy[field]}
                onChange={(event) => setDraft({ ...draft, securityPolicy: { ...draft.securityPolicy, [field]: Number(event.target.value) } })}
              />
            </label>
          ))}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('settings.mail')} description={t('settings.mailHint')} />
        <CardBody className="grid gap-3 md:grid-cols-3">
          <label className="block text-sm text-ink-2">
            {t('settings.fromName')}
            <input className={`${inputClass} mt-1`} value={draft.mailSettings.fromName} onChange={(event) => setDraft({ ...draft, mailSettings: { ...draft.mailSettings, fromName: event.target.value } })} />
          </label>
          <label className="block text-sm text-ink-2">
            {t('settings.fromEmail')}
            <input className={`${inputClass} mt-1`} dir="ltr" value={draft.mailSettings.fromEmail} onChange={(event) => setDraft({ ...draft, mailSettings: { ...draft.mailSettings, fromEmail: event.target.value } })} />
          </label>
          <label className="block text-sm text-ink-2">
            {t('settings.replyTo')}
            <input className={`${inputClass} mt-1`} dir="ltr" value={draft.mailSettings.replyTo ?? ''} onChange={(event) => setDraft({ ...draft, mailSettings: { ...draft.mailSettings, replyTo: event.target.value || null } })} />
          </label>
        </CardBody>
      </Card>

      <div className="flex items-center gap-3">
        <Button onClick={() => void save()} disabled={saving}>
          {saving ? t('saving') : t('save')}
        </Button>
        {saved && <span className="text-sm text-success">{t('saved')}</span>}
      </div>
    </div>
  );
}
