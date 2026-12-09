import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { apiRequest } from '@/lib/api';
import { AuthLayout, Field, inputClass } from './auth-layout';

export function ForgotPasswordPage(): React.ReactElement {
  const { t } = useTranslation('auth');
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    await apiRequest('/auth/forgot-password', { method: 'POST', body: { email } }).catch(() => undefined);
    setBusy(false);
    // The API answers the same way whether or not the address exists, so this screen
    // must not pretend to know more than that.
    setSent(true);
  };

  return (
    <AuthLayout
      title={t('forgot.title')}
      subtitle={t('forgot.subtitle')}
      footer={
        <Link to="/login" className="text-primary-600 hover:underline dark:text-primary-300">
          {t('forgot.back')}
        </Link>
      }
    >
      {sent ? (
        <p className="rounded-md bg-success-soft px-2.5 py-2 text-sm text-success">{t('forgot.sent')}</p>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <Field label={t('fields.email')}>
            <input
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={inputClass}
              placeholder="name@company.com"
            />
          </Field>
          <Button type="submit" variant="primary" className="w-full justify-center" disabled={busy}>
            {busy ? t('forgot.submitting') : t('forgot.submit')}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
