import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { apiGet, apiRequest, ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useUiStore } from '@/stores/ui.store';

interface PortalTicketDetail {
  id: string;
  ticketNumber: string;
  subject: string;
  status: string;
  description: string;
  createdAt: string;
  messages: Array<{ id: string; authorType: string; body: string; createdAt: string }>;
}

export function PortalTicketPage(): React.ReactElement {
  const { t } = useTranslation('portal');
  const locale = useUiStore((state) => state.locale);
  const { id } = useParams<{ id: string }>();
  const [ticket, setTicket] = useState<PortalTicketDetail | null>(null);
  const [reply, setReply] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setTicket(await apiGet<PortalTicketDetail>(`/portal/tickets/${id}`));
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const send = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (!id || !reply.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/portal/tickets/${id}/messages`, { method: 'POST', body: { body: reply.trim() } });
      setReply('');
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError && caught.code === 'TICKET_CLOSED' ? t('tickets.closed') : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  if (!ticket) return <p className="text-sm text-ink-muted">…</p>;

  return (
    <div className="space-y-4">
      <Link to="/portal" className="text-sm text-primary-600 hover:underline dark:text-primary-300">
        ← {t('tickets.back')}
      </Link>
      <Card>
        <CardHeader
          title={ticket.subject}
          description={
            <>
              <Isolate>{ticket.ticketNumber}</Isolate> ·{' '}
              <Isolate dir="auto">{formatDateTime(ticket.createdAt, locale)}</Isolate>
            </>
          }
          action={<Badge tone={ticket.status === 'resolved' || ticket.status === 'closed' ? 'success' : ticket.status === 'pending' ? 'warning' : 'neutral'}>{t(`states.${ticket.status}`)}</Badge>}
        />
        <CardBody>
          <p className="whitespace-pre-wrap text-sm text-ink">{ticket.description}</p>
          <p className="mt-3 text-xs text-ink-muted">{t('tickets.internalHidden')}</p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('tickets.conversation')} />
        <CardBody>
          <ul className="space-y-3">
            {ticket.messages.map((message) => (
              <li key={message.id} className={message.authorType === 'customer' ? 'text-end' : ''}>
                <div className={`inline-block max-w-[85%] rounded-lg px-3 py-2 text-sm ${message.authorType === 'customer' ? 'bg-primary-50 text-ink dark:bg-primary-900/40' : 'bg-surface-muted text-ink'}`}>
                  <p className="mb-0.5 text-[11px] text-ink-muted">
                    {message.authorType === 'customer' ? t('tickets.you') : t('tickets.team')} ·{' '}
                    <Isolate dir="auto">{formatDateTime(message.createdAt, locale)}</Isolate>
                  </p>
                  <p className="whitespace-pre-wrap">{message.body}</p>
                </div>
              </li>
            ))}
          </ul>

          <form onSubmit={send} className="mt-4 space-y-2">
            <textarea
              rows={3}
              value={reply}
              onChange={(event) => setReply(event.target.value)}
              placeholder={t('tickets.replyPlaceholder')}
              className="w-full rounded-lg border border-subtle bg-surface px-3 py-2 text-sm text-ink"
            />
            {error && <p className="text-sm text-danger-600">{error}</p>}
            <Button type="submit" disabled={busy || !reply.trim()}>
              {t('tickets.reply')}
            </Button>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}
