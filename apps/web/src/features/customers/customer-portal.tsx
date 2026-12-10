import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { apiGet, apiRequest, ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useUiStore } from '@/stores/ui.store';
import { useSession } from '@/features/auth/session';

interface PortalStatus {
  linked: boolean;
  email: string | null;
  status: 'none' | 'invited' | 'active' | 'suspended';
  lastLoginAt: string | null;
  invitePendingUntil: string | null;
}

/** The team's side of a customer's portal account (D-10): linked or not, invite, revoke. */
export function CustomerPortal({ customerId }: { customerId: string }): React.ReactElement {
  const { t } = useTranslation('customers');
  const locale = useUiStore((state) => state.locale);
  const { can } = useSession();
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const status = useQuery({
    queryKey: ['customer-portal', customerId],
    queryFn: () => apiGet<PortalStatus>(`/customers/${customerId}/portal`)
  });

  const refresh = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ['customer-portal', customerId] });
  };

  const invite = useMutation({
    mutationFn: () => apiRequest<{ mailDelivered: boolean }>(`/customers/${customerId}/portal/invite`, { method: 'POST' }),
    onSuccess: async (result) => {
      setError(null);
      setNotice(result?.mailDelivered ? t('portal.invited') : t('portal.invitedNoMail'));
      await refresh();
    },
    onError: (caught) => {
      setNotice(null);
      setError(caught instanceof ApiError && caught.code === 'CUSTOMER_EMAIL_REQUIRED' ? t('portal.emailRequired') : t('portal.failed'));
    }
  });

  const revoke = useMutation({
    mutationFn: () => apiRequest(`/customers/${customerId}/portal/revoke`, { method: 'POST' }),
    onSuccess: async () => {
      setError(null);
      setNotice(t('portal.revoked'));
      await refresh();
    },
    onError: () => setError(t('portal.failed'))
  });

  if (status.isLoading) return <p className="text-sm text-ink-muted">{t('portal.loading')}</p>;
  if (!status.data) return <p className="text-sm text-danger">{t('portal.failed')}</p>;

  const data = status.data;
  const tone = data.status === 'active' ? 'success' : data.status === 'invited' ? 'warning' : 'neutral';

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={tone}>{t(`portal.status.${data.status}`)}</Badge>
        <span className="text-sm text-ink-2">{data.email ?? t('portal.noEmail')}</span>
        {data.invitePendingUntil && (
          <span className="text-xs text-ink-muted">
            {t('portal.inviteUntil', { date: formatDateTime(data.invitePendingUntil, locale) })}
          </span>
        )}
        {data.lastLoginAt && (
          <span className="text-xs text-ink-muted">{t('portal.lastLogin', { date: formatDateTime(data.lastLoginAt, locale) })}</span>
        )}
      </div>
      <p className="text-xs text-ink-muted">{t('portal.explain')}</p>
      <div className="flex flex-wrap gap-2">
        {can('customers.update') && (
          <Button size="sm" variant="secondary" disabled={invite.isPending} onClick={() => invite.mutate()}>
            {data.linked ? t('portal.reinvite') : t('portal.invite')}
          </Button>
        )}
        {can('customers.update') && data.linked && (
          <Button size="sm" variant="ghost" disabled={revoke.isPending} onClick={() => revoke.mutate()}>
            {t('portal.revoke')}
          </Button>
        )}
      </div>
      {notice && <p className="text-sm text-success">{notice}</p>}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}
