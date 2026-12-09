import { useTranslation } from 'react-i18next';
import { Ticket } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';

export function TicketsPage(): React.ReactElement {
  const { t } = useTranslation('tickets');
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-ink">{t('title')}</h1>
        <p className="text-sm text-ink-muted">{t('subtitle')}</p>
      </div>
      <Card>
        <EmptyState
          icon={<Ticket className="size-5" aria-hidden="true" />}
          title={t('empty.title')}
          body={t('empty.body')}
        />
      </Card>
    </div>
  );
}
