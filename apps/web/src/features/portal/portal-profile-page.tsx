import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { usePortalSession } from './portal-session';

export function PortalProfilePage(): React.ReactElement {
  const { t } = useTranslation('portal');
  const { me, signOut } = usePortalSession();
  const navigate = useNavigate();

  const row = (label: string, value: string | null | undefined): React.ReactElement => (
    <div className="flex items-center justify-between gap-3 py-2">
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="text-sm text-ink" dir="auto">
        {value || '—'}
      </dd>
    </div>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">{t('profile.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('profile.subtitle')}</p>
      </div>
      <Card>
        <CardHeader title={me?.customer?.fullName ?? ''} />
        <CardBody>
          <dl className="divide-y divide-subtle">
            {row(t('profile.name'), me?.customer?.fullName)}
            {row(t('profile.email'), me?.customer?.email)}
            {row(t('profile.phone'), me?.customer?.phone)}
            {row(t('profile.company'), me?.customer?.companyName)}
            {row(t('profile.organization'), me?.organization?.name)}
          </dl>
          <div className="mt-4">
            <Button
              variant="ghost"
              onClick={async () => {
                await signOut();
                navigate('/portal/login', { replace: true });
              }}
            >
              {t('profile.signOut')}
            </Button>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
