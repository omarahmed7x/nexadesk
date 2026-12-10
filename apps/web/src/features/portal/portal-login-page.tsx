import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api';
import { AuthLayout, Field, inputClass } from '@/features/auth/auth-layout';
import { usePortalSession } from './portal-session';

export function PortalLoginPage(): React.ReactElement {
  const { t } = useTranslation('portal');
  const { signIn } = usePortalSession();
  const navigate = useNavigate();
  const location = useLocation() as { state?: { from?: string } };
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signIn({ email, password });
      navigate(location.state?.from ?? '/portal', { replace: true });
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(
          caught.code === 'INVALID_CREDENTIALS'
            ? t('errors.invalidCredentials')
            : caught.code === 'ACCOUNT_LOCKED'
              ? t('errors.locked')
              : caught.code === 'PORTAL_ACCOUNT_MISSING'
                ? t('errors.notPortal')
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
    <AuthLayout title={t('login.title')} subtitle={t('login.subtitle')} footer={<span className="text-xs text-ink-muted">{t('login.noAccount')}</span>}>
      <form onSubmit={submit} className="space-y-3">
        <Field label={t('login.email')}>
          <input type="email" required autoComplete="email" className={inputClass} value={email} onChange={(event) => setEmail(event.target.value)} />
        </Field>
        <Field label={t('login.password')}>
          <input type="password" required autoComplete="current-password" className={inputClass} value={password} onChange={(event) => setPassword(event.target.value)} />
        </Field>
        {error && <p className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700 dark:bg-danger-900/30 dark:text-danger-200">{error}</p>}
        <Button type="submit" variant="primary" className="w-full" disabled={busy}>
          {t('login.submit')}
        </Button>
        <Link to="/portal/reset" className="block text-center text-sm text-primary-600 hover:underline dark:text-primary-300">
          {t('login.forgot')}
        </Link>
      </form>
    </AuthLayout>
  );
}
