import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { apiGet, apiRequest } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useUiStore } from '@/stores/ui.store';

interface PortalTicket {
  id: string;
  ticketNumber: string;
  subject: string;
  status: string;
  createdAt: string;
  lastActivityAt: string;
  unread: boolean;
}

const tone = (status: string): 'success' | 'warning' | 'danger' | 'neutral' =>
  status === 'resolved' || status === 'closed' ? 'success' : status === 'pending' ? 'warning' : 'neutral';

export function PortalTicketsPage(): React.ReactElement {
  const { t } = useTranslation('portal');
  const locale = useUiStore((state) => state.locale);
  const [tickets, setTickets] = useState<PortalTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setTickets(await apiGet<PortalTicket[]>('/portal/tickets'));
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    try {
      await apiRequest('/portal/tickets', { method: 'POST', body: { subject, description } });
      setSubject('');
      setDescription('');
      setOpen(false);
      await load();
    } catch {
      setError(t('errors.unexpected'));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-ink">{t('tickets.title')}</h1>
          <p className="mt-1 text-sm text-ink-muted">{t('tickets.subtitle')}</p>
        </div>
        <Button onClick={() => setOpen((value) => !value)}>{t('tickets.open')}</Button>
      </div>

      {open && (
        <Card>
          <CardHeader title={t('tickets.newTitle')} />
          <CardBody>
            <form onSubmit={create} className="space-y-3">
              <input
                required
                minLength={3}
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                placeholder={t('tickets.subject')}
                className="w-full rounded-lg border border-subtle bg-surface px-3 py-2 text-sm text-ink"
              />
              <textarea
                required
                rows={4}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder={t('tickets.description')}
                className="w-full rounded-lg border border-subtle bg-surface px-3 py-2 text-sm text-ink"
              />
              {error && <p className="text-sm text-danger-600">{error}</p>}
              <div className="flex gap-2">
                <Button type="submit">{t('tickets.send')}</Button>
                <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                  {t('tickets.cancel')}
                </Button>
              </div>
            </form>
          </CardBody>
        </Card>
      )}

      <Card>
        <CardBody>
          {loading ? (
            <p className="text-sm text-ink-muted">…</p>
          ) : tickets.length === 0 ? (
            <EmptyState title={t('tickets.empty')} />
          ) : (
            <ul className="divide-y divide-subtle">
              {tickets.map((ticket) => (
                <li key={ticket.id}>
                  <Link to={`/portal/tickets/${ticket.id}`} className="flex flex-wrap items-center justify-between gap-2 py-3 hover:bg-surface-muted">
                    <div className="flex items-start gap-2">
                      <span
                        aria-hidden={!ticket.unread}
                        className={
                          ticket.unread
                            ? 'mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary-500'
                            : 'mt-1.5 h-2 w-2 shrink-0 rounded-full bg-transparent'
                        }
                      />
                      <div>
                        <p className={ticket.unread ? 'text-sm font-semibold text-ink' : 'text-sm font-medium text-ink'}>
                          {ticket.subject}
                          {ticket.unread && <span className="sr-only"> — {t('tickets.unread')}</span>}
                        </p>
                        <p className="mt-0.5 text-xs text-ink-muted">
                          <Isolate>{ticket.ticketNumber}</Isolate> ·{' '}
                          <Isolate dir="auto">{formatDateTime(ticket.lastActivityAt, locale)}</Isolate>
                        </p>
                      </div>
                    </div>
                    <Badge tone={tone(ticket.status)}>{t(`states.${ticket.status}`)}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
