import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Lock, Send, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { apiGet, apiRequest, ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useUiStore } from '@/stores/ui.store';
import { useSession } from '@/features/auth/session';
import { priorityTone, statusTone } from './tickets-page';

interface AllowedTransition {
  to: string;
  requiresReason: boolean;
  requiresPublicReply: boolean;
}

interface TicketDetail {
  id: string;
  ticketNumber: string;
  subject: string;
  description: string;
  status: string;
  priority: string;
  customerId: string;
  customerName: string;
  assignedMembershipId: string | null;
  createdAt: string;
  lastActivityAt: string;
  version: number;
  allowedTransitions: AllowedTransition[];
}

interface TicketMessage {
  id: string;
  authorType: string;
  authorName: string | null;
  messageType: string;
  body: string;
  isInternal: boolean;
  createdAt: string;
}

const textareaClass =
  'w-full rounded-md border border-strong bg-surface-2 px-2.5 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-primary-400 focus:bg-surface focus:outline-none';

export function TicketDetailPage(): React.ReactElement {
  const { id = '' } = useParams();
  const { t } = useTranslation('tickets');
  const locale = useUiStore((state) => state.locale);
  const { can, user } = useSession();
  const queryClient = useQueryClient();
  const [body, setBody] = useState('');
  const [isInternal, setIsInternal] = useState(false);
  const [reason, setReason] = useState('');
  const [pendingStatus, setPendingStatus] = useState<AllowedTransition | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ticket = useQuery({ queryKey: ['ticket', id], queryFn: () => apiGet<TicketDetail>(`/tickets/${id}`) });
  const messages = useQuery({
    queryKey: ['ticket-messages', id],
    queryFn: () => apiGet<TicketMessage[]>(`/tickets/${id}/messages`)
  });

  const describe = (caught: unknown): string => {
    if (caught instanceof ApiError) {
      if (caught.code === 'TICKET_PUBLIC_REPLY_REQUIRED') return t('errors.publicReply');
      if (caught.code === 'TICKET_REASON_REQUIRED') return t('errors.reason');
      if (caught.code === 'TICKET_CONFLICT') return t('errors.conflict');
      if (caught.code === 'TICKET_INVALID_TRANSITION') return t('errors.transition');
      return caught.message;
    }
    return t('errors.unexpected');
  };

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['ticket', id] });
    void queryClient.invalidateQueries({ queryKey: ['ticket-messages', id] });
    void queryClient.invalidateQueries({ queryKey: ['tickets'] });
  };

  const send = useMutation({
    mutationFn: () => apiRequest(`/tickets/${id}/messages`, { method: 'POST', body: { body, isInternal } }),
    onSuccess: () => {
      setError(null);
      setBody('');
      refresh();
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const changeStatus = useMutation({
    mutationFn: (input: { to: string; reason?: string | null }) =>
      apiRequest(`/tickets/${id}/status`, {
        method: 'PATCH',
        body: { status: input.to, reason: input.reason ?? null, version: ticket.data?.version ?? 0 }
      }),
    onSuccess: () => {
      setError(null);
      setPendingStatus(null);
      setReason('');
      setNotice(t('notices.statusChanged'));
      refresh();
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const assignToMe = useMutation({
    mutationFn: () => apiRequest(`/tickets/${id}/assign`, { method: 'PATCH', body: { membershipId: user?.membership.id ?? null } }),
    onSuccess: () => {
      setError(null);
      setNotice(t('notices.assigned'));
      refresh();
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  if (ticket.isLoading) {
    return <p className="text-sm text-ink-muted">{t('loading')}</p>;
  }
  if (ticket.isError || !ticket.data) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-danger">{t('errors.notFound')}</p>
        <Link to="/tickets" className="text-sm text-primary-600 hover:underline">
          {t('backToList')}
        </Link>
      </div>
    );
  }

  const row = ticket.data;
  const canWrite = can('tickets.reply') || can('tickets.note.internal');

  return (
    <div className="space-y-4">
      <Link to="/tickets" className="inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
        {t('backToList')}
      </Link>

      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold text-ink">{row.subject}</h1>
          <Badge tone={statusTone(row.status)}>{t(`status.${row.status}`)}</Badge>
          <Badge tone={priorityTone(row.priority)}>{t(`priority.${row.priority}`)}</Badge>
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-ink-muted">
          <span dir="ltr">{row.ticketNumber}</span>
          <span aria-hidden="true">·</span>
          <span dir="auto">{row.customerName}</span>
          <span aria-hidden="true">·</span>
          <span>{formatDate(row.createdAt, locale)}</span>
        </p>
      </div>

      {notice && <p className="rounded-md bg-success-soft px-3 py-2 text-sm text-success">{notice}</p>}
      {error && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <Card>
        <CardHeader
          title={t('detail.actions')}
          description={t('detail.actionsBody')}
          action={
            can('tickets.assign') && !row.assignedMembershipId ? (
              <Button
                variant="secondary"
                size="sm"
                className="hidden gap-1.5 sm:inline-flex"
                onClick={() => assignToMe.mutate()}
                disabled={assignToMe.isPending}
              >
                <UserPlus className="size-4" />
                {t('detail.assignToMe')}
              </Button>
            ) : undefined
          }
        />
        <CardBody className="space-y-3">
          {can('tickets.assign') && !row.assignedMembershipId && (
            <Button
              variant="secondary"
              size="sm"
              className="gap-1.5 sm:hidden"
              onClick={() => assignToMe.mutate()}
              disabled={assignToMe.isPending}
            >
              <UserPlus className="size-4" />
              {t('detail.assignToMe')}
            </Button>
          )}
          <div className="flex flex-wrap gap-1.5">
            {row.allowedTransitions.length === 0 ? (
              <p className="text-sm text-ink-muted">{t('detail.noTransitions')}</p>
            ) : (
              row.allowedTransitions.map((transition) => (
                <Button
                  key={transition.to}
                  variant="secondary"
                  size="sm"
                  disabled={changeStatus.isPending}
                  onClick={() => {
                    if (transition.requiresReason) {
                      setPendingStatus(transition);
                      return;
                    }
                    changeStatus.mutate({ to: transition.to });
                  }}
                >
                  {t(`actions.${transition.to}`)}
                </Button>
              ))
            )}
          </div>
          {pendingStatus?.requiresReason && (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (reason.trim()) changeStatus.mutate({ to: pendingStatus.to, reason });
              }}
            >
              <label className="min-w-[240px] flex-1">
                <span className="mb-1 block text-xs font-medium text-ink-2">{t('detail.reason')}</span>
                <input
                  className="h-8 w-full rounded-md border border-strong bg-surface-2 px-2.5 text-sm text-ink focus:border-primary-400 focus:outline-none"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
              <Button type="submit" variant="primary" size="sm" disabled={!reason.trim() || changeStatus.isPending}>
                {t('actions.confirm')}
              </Button>
            </form>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('detail.description')} />
        <CardBody>
          <p className="whitespace-pre-line text-sm text-ink">{row.description}</p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('detail.conversation')} description={t('detail.conversationBody')} />
        <CardBody className="space-y-3">
          {messages.isLoading ? (
            <p className="text-sm text-ink-muted">{t('loading')}</p>
          ) : !messages.data || messages.data.length === 0 ? (
            <p className="text-sm text-ink-muted">{t('detail.noMessages')}</p>
          ) : (
            <ul className="space-y-2">
              {messages.data.map((message) => (
                <li
                  key={message.id}
                  className={
                    message.isInternal
                      ? 'rounded-md border border-warning-soft bg-warning-soft/40 px-3 py-2'
                      : 'rounded-md border border-subtle bg-surface-2 px-3 py-2'
                  }
                >
                  <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                    <span className="font-medium text-ink-2">{message.authorName ?? t('detail.system')}</span>
                    {message.isInternal && (
                      <span className="inline-flex items-center gap-1 text-warning">
                        <Lock className="size-3" aria-hidden="true" />
                        {t('detail.internal')}
                      </span>
                    )}
                    <span>{formatDate(message.createdAt, locale)}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-line text-sm text-ink">{message.body}</p>
                </li>
              ))}
            </ul>
          )}

          {canWrite && (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (body.trim()) send.mutate();
              }}
            >
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-ink-2">{t('detail.reply')}</span>
                <textarea
                  className={textareaClass}
                  rows={3}
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  placeholder={t('detail.replyPlaceholder')}
                />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {can('tickets.note.internal') ? (
                  <label className="flex items-center gap-2 text-sm text-ink-2">
                    <input type="checkbox" checked={isInternal} onChange={(event) => setIsInternal(event.target.checked)} />
                    {t('detail.internalToggle')}
                  </label>
                ) : (
                  <span />
                )}
                <Button type="submit" variant="primary" size="sm" className="gap-1.5" disabled={send.isPending || !body.trim()}>
                  <Send className="size-4" />
                  {t('detail.send')}
                </Button>
              </div>
            </form>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
