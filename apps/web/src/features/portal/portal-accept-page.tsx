import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { apiRequest, ApiError } from '@/lib/api';
import { AuthLayout, Field, inputClass } from '@/features/auth/auth-layout';

export function PortalAcceptPage(): React.ReactElement {
  const { t } = useTranslation('portal');
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError(t('accept.subtitle'));
      return;
    }
    setState('busy');
    try {
      await apiRequest('/portal/accept', { method: 'POST', body: { token, password } });
      setState('done');
    } catch (caught) {
      setState('idle');
      if (caught instanceof ApiError) {
        setError(caught.code === 'PORTAL_TOKEN_EXPIRED' || caught.code === 'PORTAL_TOKEN_USED' ? t('accept.expired') : caught.message);
      } else {
        setError(t('errors.unexpected'));
      }
    }
  };

  if (!token) {
    return (
      <AuthLayout title={t('accept.title')} subtitle={t('accept.missing')}>
        <Link to="/portal/login" className="text-sm text-primary-600 hover:underline dark:text-primary-300">
          {t('login.title')}
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={t('accept.title')} subtitle={t('accept.subtitle')}>
      {state === 'done' ? (
        <div className="space-y-3">
          <p className="rounded-lg bg-success-50 px-3 py-2 text-sm text-success-700 dark:bg-success-900/30 dark:text-success-200">{t('accept.done')}</p>
          <Link to="/portal/login" className="block text-sm text-primary-600 hover:underline dark:text-primary-300">
            {t('login.submit')}
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <Field label={t('accept.title')}>
            <input type="password" required minLength={10} autoComplete="new-password" className={inputClass} value={password} onChange={(event) => setPassword(event.target.value)} />
          </Field>
          <Field label={t('accept.submit')}>
            <input type="password" required minLength={10} autoComplete="new-password" className={inputClass} value={confirm} onChange={(event) => setConfirm(event.target.value)} />
          </Field>
          {error && <p className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700 dark:bg-danger-900/30 dark:text-danger-200">{error}</p>}
          <Button type="submit" variant="primary" className="w-full" disabled={state === 'busy'}>
            {t('accept.submit')}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
