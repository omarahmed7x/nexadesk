import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { apiRequest, ApiError } from '@/lib/api';
import { AuthLayout } from './auth-layout';

type State = 'verifying' | 'verified' | 'invalid';

export function VerifyEmailPage(): React.ReactElement {
  const { t } = useTranslation('auth');
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [state, setState] = useState<State>('verifying');
  const [email, setEmail] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!token) {
      setState('invalid');
      return;
    }
    apiRequest<{ status: string; email: string }>('/auth/verify-email', { method: 'POST', body: { token } })
      .then((result) => {
        setEmail(result.email);
        setState('verified');
      })
      .catch((error: unknown) => {
        setState('invalid');
        if (!(error instanceof ApiError)) throw error;
      });
  }, [token]);

  return (
    <AuthLayout
      title={t('verify.title')}
      subtitle={t('verify.subtitle')}
      footer={
        <Link to="/login" className="text-primary-600 hover:underline dark:text-primary-300">
          {t('verify.backToLogin')}
        </Link>
      }
    >
      {state === 'verifying' && <p className="text-sm text-ink-muted">{t('verify.verifying')}</p>}
      {state === 'verified' && (
        <div className="space-y-2">
          <p className="rounded-md bg-success-soft px-2.5 py-2 text-sm text-success">
            {email ? t('verify.done', { email }) : t('verify.doneNoEmail')}
          </p>
          <Link
            to="/login"
            className="inline-flex h-9 w-full items-center justify-center rounded-md bg-primary-500 px-3.5 text-base font-medium text-on-primary hover:bg-primary-600"
          >
            {t('verify.signIn')}
          </Link>
        </div>
      )}
      {state === 'invalid' && (
        <div className="space-y-2">
          <p className="rounded-md bg-danger-soft px-2.5 py-2 text-sm text-danger">{t('verify.invalid')}</p>
          <p className="text-sm text-ink-muted">{t('verify.invalidBody')}</p>
        </div>
      )}
    </AuthLayout>
  );
}
