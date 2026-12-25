import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dropdown } from '@/components/ui/dropdown';
import { apiGet, apiRequest } from '@/lib/api';
import { formatRelative } from '@/lib/format';
import { acquireRealtime } from '@/lib/realtime';
import { useUiStore } from '@/stores/ui.store';
import { useSession } from '@/features/auth/session';

interface NotificationRow {
  id: string;
  type: string;
  titleKey: string;
  bodyParams: Record<string, unknown>;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}

interface NotificationList {
  items: NotificationRow[];
  unreadCount: number;
}

/**
 * The bell shows what the server stored, not a local guess: the list and the counter come
 * from the API, and a socket event only tells the query to refresh.
 */
export function NotificationBell(): React.ReactElement {
  const { t } = useTranslation('notifications');
  const locale = useUiStore((state) => state.locale);
  const { status, user } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const notifications = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiGet<NotificationList>('/notifications?limit=10'),
    enabled: status === 'authenticated'
  });

  useEffect(() => {
    if (status !== 'authenticated') return undefined;
    const connection = acquireRealtime({
      onStatus: () => undefined,
      onMessage: () => undefined,
      onTyping: () => undefined,
      onRead: () => undefined,
      onConversationUpdated: () => undefined,
      onNotification: () => void queryClient.invalidateQueries({ queryKey: ['notifications'] })
    });
    return () => connection.release();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, user?.id]);

  const markAll = useMutation({
    mutationFn: () => apiRequest('/notifications/read-all', { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['notifications'] })
  });

  const markOne = useMutation({
    mutationFn: (id: string) => apiRequest(`/notifications/${id}/read`, { method: 'PATCH' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['notifications'] })
  });

  const unread = notifications.data?.unreadCount ?? 0;
  const items = notifications.data?.items ?? [];

  return (
    <Dropdown
      className="w-80 max-sm:fixed max-sm:inset-x-2 max-sm:top-[calc(var(--topbar-height)+6px)] max-sm:w-auto max-sm:min-w-0"
      trigger={({ toggle, id, open, panelId }) => (
        <Button
          variant="ghost"
          size="icon"
          onClick={toggle}
          id={id}
          aria-label={t('title')}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={panelId}
          className="relative"
        >
          <Bell className="size-[18px]" />
          {unread > 0 && (
            <span
              className="absolute -end-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full bg-danger text-[10px] font-medium text-on-primary"
              dir="ltr"
            >
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </Button>
      )}
    >
      {({ close }) => (
        <div className="w-80 p-2">
          <div className="flex items-center justify-between gap-2 pb-1">
            <span className="text-sm font-medium text-ink">{t('title')}</span>
            <Badge tone={unread > 0 ? 'primary' : 'neutral'}>{t('unread', { count: unread })}</Badge>
          </div>

          {notifications.isLoading ? (
            <p className="pt-1 text-sm text-ink-muted">{t('loading')}</p>
          ) : items.length === 0 ? (
            <>
              <p className="pt-1 text-sm text-ink-muted">{t('empty')}</p>
              <p className="pt-1 text-xs text-ink-muted">{t('emptyBody')}</p>
            </>
          ) : (
            <ul className="max-h-80 divide-y divide-subtle overflow-y-auto">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={
                      item.readAt
                        ? 'block w-full px-1 py-2 text-start text-sm text-ink-2 hover:bg-surface-2'
                        : 'block w-full px-1 py-2 text-start text-sm text-ink hover:bg-surface-2'
                    }
                    onClick={() => {
                      if (!item.readAt) markOne.mutate(item.id);
                      if (item.entityType === 'conversation' && item.entityId) {
                        close();
                        navigate(`/conversations/${item.entityId}`);
                      }
                    }}
                  >
                    <span className="flex items-start gap-2">
                      {!item.readAt && <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary-500" aria-hidden="true" />}
                      <span className="min-w-0 flex-1">
                        <span className="block line-clamp-2">{t(item.titleKey.replace(/^notifications\./, ''), item.bodyParams as Record<string, string>)}</span>
                        {typeof item.bodyParams.preview === 'string' && (
                          <span className="mt-0.5 block truncate text-xs text-ink-muted">{item.bodyParams.preview}</span>
                        )}
                        <span className="mt-0.5 block text-xs text-ink-muted">{formatRelative(item.createdAt, locale)}</span>
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {unread > 0 && (
            <div className="pt-1">
              <Button variant="ghost" size="sm" onClick={() => markAll.mutate()} disabled={markAll.isPending}>
                {t('markAllRead')}
              </Button>
            </div>
          )}
        </div>
      )}
    </Dropdown>
  );
}
