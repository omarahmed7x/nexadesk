import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { usePlatformSession, type PlatformUser } from './platform-session';

const fieldClass =
  'h-9 w-full rounded-md border border-strong bg-surface-2 px-3 text-sm text-ink focus:border-primary-400 focus:outline-none';

interface LoginResponse {
  accessToken: string;
  user: PlatformUser;
  permissions: string[];
}

/** Platform administration sign-in: a separate door, a separate scope (docs/07 §3.10). */
export function PlatformLoginPage(): React.ReactElement {
  const { t } = useTranslation('platform');
  const navigate = useNavigate();
  const { signIn } = usePlatformSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`${import.meta.env.VITE_API_URL ?? '/api/v1'}/platform/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const body = (await response.json().catch(() => null)) as LoginResponse | null;
      if (!response.ok || !body) {
        setError(t('login.invalid'));
        return;
      }
      signIn(body);
      navigate('/platform/organizations', { replace: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-4">
      <div className="w-full max-w-sm">
        <Card>
          <CardHeader title={t('login.title')} description={t('login.subtitle')} />
          <CardBody>
            <form className="space-y-3" onSubmit={submit}>
              <label className="block text-sm text-ink-2">
                {t('login.email')}
                <input
                  className={`${fieldClass} mt-1`}
                  type="email"
                  autoComplete="username"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
              </label>
              <label className="block text-sm text-ink-2">
                {t('login.password')}
                <input
                  className={`${fieldClass} mt-1`}
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
              </label>
              {error && <p className="text-sm text-danger">{error}</p>}
              <Button type="submit" disabled={busy} className="w-full">
                {busy ? t('login.busy') : t('login.submit')}
              </Button>
            </form>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
