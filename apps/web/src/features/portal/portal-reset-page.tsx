import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { apiRequest, ApiError } from '@/lib/api';
import { AuthLayout, Field, inputClass } from '@/features/auth/auth-layout';

/**
 * One page for both halves of the reset: the request form when there is no token in the URL,
 * and the new-password form when there is one. The mailed link points at /portal/reset?token=…
 */
export function PortalResetPage(): React.ReactElement {
  const { t } = useTranslation('portal');
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  return token ? <ResetConfirm token={token} /> : <ResetRequest />;
}

function ResetRequest(): React.ReactElement {
  const { t } = useTranslation('portal');
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    setState('busy');
    try {
      await apiRequest('/portal/password-reset', { method: 'POST', body: { email } });
      setState('sent');
    } catch (caught) {
      setState('idle');
      setError(caught instanceof ApiError ? caught.message : t('errors.unexpected'));
    }
  };

  return (
    <AuthLayout title={t('reset.requestTitle')} subtitle={t('reset.requestSubtitle')}>
      {state === 'sent' ? (
        <div className="space-y-3">
          <p className="rounded-lg bg-success-50 px-3 py-2 text-sm text-success-700 dark:bg-success-900/30 dark:text-success-200">{t('reset.requestSent')}</p>
          <Link to="/portal/login" className="block text-sm text-primary-600 hover:underline dark:text-primary-300">
            {t('login.title')}
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <Field label={t('login.email')}>
            <input type="email" required autoComplete="email" className={inputClass} value={email} onChange={(event) => setEmail(event.target.value)} />
          </Field>
          {error && <p className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700 dark:bg-danger-900/30 dark:text-danger-200">{error}</p>}
          <Button type="submit" variant="primary" className="w-full" disabled={state === 'busy'}>
            {t('reset.requestSubmit')}
          </Button>
          <Link to="/portal/login" className="block text-center text-sm text-primary-600 hover:underline dark:text-primary-300">
            {t('login.title')}
          </Link>
        </form>
      )}
    </AuthLayout>
  );
}

function ResetConfirm({ token }: { token: string }): React.ReactElement {
  const { t } = useTranslation('portal');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError(t('reset.mismatch'));
      return;
    }
    setState('busy');
    try {
      await apiRequest('/portal/password-reset/confirm', { method: 'POST', body: { token, password } });
      setState('done');
    } catch (caught) {
      setState('idle');
      if (caught instanceof ApiError) {
        setError(
          caught.code === 'PORTAL_RESET_USED' || caught.code === 'PORTAL_RESET_INVALID'
            ? t('reset.used')
            : caught.code === 'PORTAL_RESET_EXPIRED'
              ? t('reset.expired')
              : caught.message
        );
      } else {
        setError(t('errors.unexpected'));
      }
    }
  };

  return (
    <AuthLayout title={t('reset.confirmTitle')} subtitle={t('reset.confirmSubtitle')}>
      {state === 'done' ? (
        <div className="space-y-3">
          <p className="rounded-lg bg-success-50 px-3 py-2 text-sm text-success-700 dark:bg-success-900/30 dark:text-success-200">{t('reset.done')}</p>
          <Link to="/portal/login" className="block text-sm text-primary-600 hover:underline dark:text-primary-300">
            {t('login.submit')}
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <Field label={t('login.password')}>
            <input type="password" required minLength={10} autoComplete="new-password" className={inputClass} value={password} onChange={(event) => setPassword(event.target.value)} />
          </Field>
          <Field label={t('reset.confirmLabel')}>
            <input type="password" required minLength={10} autoComplete="new-password" className={inputClass} value={confirm} onChange={(event) => setConfirm(event.target.value)} />
          </Field>
          {error && <p className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700 dark:bg-danger-900/30 dark:text-danger-200">{error}</p>}
          <Button type="submit" variant="primary" className="w-full" disabled={state === 'busy'}>
            {t('reset.confirmSubmit')}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
