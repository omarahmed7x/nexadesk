import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { apiRequest, ApiError } from '@/lib/api';
import { AuthLayout, Field, inputClass } from './auth-layout';
import { useSession } from './session';

export function LoginPage(): React.ReactElement {
  const { t } = useTranslation('auth');
  const { signIn } = useSession();
  const navigate = useNavigate();
  const location = useLocation() as { state?: { from?: string } };
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [organizationSlug, setOrganizationSlug] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [resendState, setResendState] = useState<'idle' | 'sending' | 'sent'>('idle');

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    setNeedsVerification(false);
    setBusy(true);
    try {
      await signIn({ email, password, ...(organizationSlug.trim() ? { organizationSlug: organizationSlug.trim() } : {}) });
      navigate(location.state?.from ?? '/', { replace: true });
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'EMAIL_NOT_VERIFIED') {
        setNeedsVerification(true);
        setError(t('errors.emailNotVerified'));
      } else if (caught instanceof ApiError) {
        setError(
          caught.code === 'INVALID_CREDENTIALS'
            ? t('errors.invalidCredentials')
            : caught.code === 'ACCOUNT_LOCKED'
              ? t('errors.locked')
              : caught.code === 'ACCOUNT_SUSPENDED'
                ? t('errors.suspended')
                : caught.code === 'MULTIPLE_ORGANIZATIONS'
                  ? t('errors.multipleOrganizations')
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
      title={t('login.title')}
      subtitle={t('login.subtitle')}
      footer={
        <Link to="/forgot-password" className="text-primary-600 hover:underline dark:text-primary-300">
          {t('login.forgot')}
        </Link>
      }
    >
      <form onSubmit={submit} className="space-y-3">
        <Field label={t('fields.email')}>
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={inputClass}
            placeholder="name@company.com"
          />
        </Field>
        <Field label={t('fields.password')}>
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className={inputClass}
          />
        </Field>
        <Field label={t('fields.organization')} hint={t('login.organizationHint')}>
          <input
            type="text"
            autoComplete="off"
            value={organizationSlug}
            onChange={(event) => setOrganizationSlug(event.target.value)}
            className={inputClass}
            placeholder="acme"
          />
        </Field>

        {error && (
          <p role="alert" className="rounded-md bg-danger-soft px-2.5 py-2 text-sm text-danger">
            {error}
          </p>
        )}

        {needsVerification && (
          <div className="rounded-md border border-subtle bg-surface-2 px-2.5 py-2 text-sm text-ink-2">
            {resendState === 'sent' ? (
              <p className="text-success">{t('login.resent')}</p>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span>{t('login.resendHint')}</span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={resendState === 'sending' || !email.trim()}
                  onClick={() => {
                    setResendState('sending');
                    void apiRequest('/auth/resend-verification', { method: 'POST', body: { email } })
                      .catch(() => undefined)
                      .then(() => setResendState('sent'));
                  }}
                >
                  {resendState === 'sending' ? t('login.resending') : t('login.resend')}
                </Button>
              </div>
            )}
          </div>
        )}

        <Button type="submit" variant="primary" className="w-full justify-center" disabled={busy}>
          {busy ? t('login.submitting') : t('login.submit')}
        </Button>
      </form>
    </AuthLayout>
  );
}
