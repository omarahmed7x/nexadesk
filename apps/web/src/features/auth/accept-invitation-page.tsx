import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { apiRequest, ApiError } from '@/lib/api';
import { AuthLayout, Field, inputClass } from './auth-layout';

interface Accepted {
  organizationSlug: string;
  email: string;
}

export function AcceptInvitationPage(): React.ReactElement {
  const { t } = useTranslation('auth');
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState<Accepted | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await apiRequest<Accepted>('/invitations/accept', {
        method: 'POST',
        body: { token, ...(fullName.trim() ? { fullName: fullName.trim() } : {}), ...(password ? { password } : {}) }
      });
      setAccepted(result);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(
          caught.code === 'INVALID_INVITATION'
            ? t('errors.invalidInvitation')
            : caught.code === 'PROFILE_REQUIRED'
              ? t('errors.profileRequired')
              : caught.message
        );
      } else {
        setError(t('errors.unexpected'));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title={t('accept.title')}
      subtitle={t('accept.subtitle')}
      footer={
        <Link to="/login" className="text-primary-600 hover:underline dark:text-primary-300">
          {t('accept.back')}
        </Link>
      }
    >
      {accepted ? (
        <div className="space-y-2">
          <p className="rounded-md bg-success-soft px-2.5 py-2 text-sm text-success">
            {t('accept.done', { organization: accepted.organizationSlug })}
          </p>
          <p className="text-sm text-ink-muted">{t('accept.nowSignIn')}</p>
        </div>
      ) : !token ? (
        <p className="rounded-md bg-danger-soft px-2.5 py-2 text-sm text-danger">{t('accept.missingToken')}</p>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <p className="text-sm text-ink-muted">{t('accept.existingAccountHint')}</p>
          <Field label={t('fields.fullName')}>
            <input value={fullName} onChange={(event) => setFullName(event.target.value)} className={inputClass} />
          </Field>
          <Field label={t('fields.password')} hint={t('fields.passwordRules')}>
            <input
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={inputClass}
            />
          </Field>
          {error && (
            <p role="alert" className="rounded-md bg-danger-soft px-2.5 py-2 text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" className="w-full justify-center" disabled={busy}>
            {busy ? t('accept.submitting') : t('accept.submit')}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
