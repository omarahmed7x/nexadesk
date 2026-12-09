import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { apiRequest, ApiError } from '@/lib/api';
import { AuthLayout, Field, inputClass } from './auth-layout';

export function ResetPasswordPage(): React.ReactElement {
  const { t } = useTranslation('auth');
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    if (password !== confirmation) {
      setError(t('errors.passwordMismatch'));
      return;
    }
    setBusy(true);
    try {
      await apiRequest('/auth/reset-password', { method: 'POST', body: { token, password } });
      setDone(true);
    } catch (caught) {
      setError(caught instanceof ApiError && caught.code === 'INVALID_TOKEN' ? t('errors.invalidToken') : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title={t('reset.title')}
      subtitle={t('reset.subtitle')}
      footer={
        <Link to="/login" className="text-primary-600 hover:underline dark:text-primary-300">
          {t('reset.back')}
        </Link>
      }
    >
      {done ? (
        <p className="rounded-md bg-success-soft px-2.5 py-2 text-sm text-success">{t('reset.done')}</p>
      ) : !token ? (
        <p className="rounded-md bg-danger-soft px-2.5 py-2 text-sm text-danger">{t('reset.missingToken')}</p>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <Field label={t('fields.newPassword')} hint={t('fields.passwordRules')}>
            <input
              type="password"
              required
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={inputClass}
            />
          </Field>
          <Field label={t('fields.confirmPassword')}>
            <input
              type="password"
              required
              autoComplete="new-password"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              className={inputClass}
            />
          </Field>
          {error && (
            <p role="alert" className="rounded-md bg-danger-soft px-2.5 py-2 text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" className="w-full justify-center" disabled={busy}>
            {busy ? t('reset.submitting') : t('reset.submit')}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
