import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Button } from '@/components/ui/button';

export function NotFoundPage(): React.ReactElement {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <Card>
      <EmptyState
        icon={<Compass className="size-5" aria-hidden="true" />}
        title="404"
        body={t('dashboard.noData')}
        action={
          <Button variant="secondary" onClick={() => navigate('/')}>
            {t('actions.backToDashboard')}
          </Button>
        }
      />
    </Card>
  );
}
