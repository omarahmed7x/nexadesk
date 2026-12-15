import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Archive, ArrowLeft, Lock, Paperclip, Send, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { apiGet, apiRequest, ApiError } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useUiStore } from '@/stores/ui.store';
import { useSession } from '@/features/auth/session';
import { priorityTone, statusTone, type TicketTagOption, type TicketTagRef } from './tickets-page';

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
  tags: TicketTagRef[];
  sla: {
    policyName: string;
    firstResponseDueAt: string;
    resolutionDueAt: string;
    firstResponseAt: string | null;
    resolvedAt: string | null;
    pausedAt: string | null;
    totalPausedSeconds: number;
    state: string;
  } | null;
}

interface TicketAttachment {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

interface TicketActivity {
  id: string;
  action: string;
  field: string | null;
  fromValue: string | null;
  toValue: string | null;
  actorName: string | null;
  createdAt: string;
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
  const navigate = useNavigate();
  const [body, setBody] = useState('');
  const [isInternal, setIsInternal] = useState(false);
  const [reason, setReason] = useState('');
  const [pendingStatus, setPendingStatus] = useState<AllowedTransition | null>(null);
  const [newTag, setNewTag] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ticket = useQuery({ queryKey: ['ticket', id], queryFn: () => apiGet<TicketDetail>(`/tickets/${id}`) });
  const messages = useQuery({
    queryKey: ['ticket-messages', id],
    queryFn: () => apiGet<TicketMessage[]>(`/tickets/${id}/messages`)
  });
  const attachments = useQuery({
    queryKey: ['ticket-attachments', id],
    queryFn: () => apiGet<TicketAttachment[]>(`/tickets/${id}/attachments`)
  });
  const activity = useQuery({
    queryKey: ['ticket-activity', id],
    queryFn: () => apiGet<TicketActivity[]>(`/tickets/${id}/activity`)
  });
  const tagOptions = useQuery({
    queryKey: ['ticket-tags'],
    queryFn: () => apiGet<TicketTagOption[]>('/tickets/tags'),
    enabled: can('tickets.view')
  });

  const describe = (caught: unknown): string => {
    if (caught instanceof ApiError) {
      if (caught.code === 'TICKET_PUBLIC_REPLY_REQUIRED') return t('errors.publicReply');
      if (caught.code === 'TICKET_REASON_REQUIRED') return t('errors.reason');
      if (caught.code === 'TICKET_CONFLICT') return t('errors.conflict');
      if (caught.code === 'TICKET_INVALID_TRANSITION') return t('errors.transition');
      if (caught.code === 'TAG_EXISTS') return t('errors.tagExists');
      return caught.message;
    }
    return t('errors.unexpected');
  };

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['ticket', id] });
    void queryClient.invalidateQueries({ queryKey: ['ticket-messages', id] });
    void queryClient.invalidateQueries({ queryKey: ['ticket-attachments', id] });
    void queryClient.invalidateQueries({ queryKey: ['ticket-activity', id] });
    void queryClient.invalidateQueries({ queryKey: ['tickets'] });
    void queryClient.invalidateQueries({ queryKey: ['ticket-tags'] });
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

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append('file', file);
      const response = await fetch(`/api/v1/tickets/${id}/attachments`, {
        method: 'POST',
        credentials: 'include',
        body: form
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
        throw new ApiError(t('errors.upload'), response.status, payload?.error?.code);
      }
      return response.json();
    },
    onSuccess: () => {
      setError(null);
      setNotice(t('notices.uploaded'));
      refresh();
    },
    onError: (caught) => {
      setNotice(null);
      setError(caught instanceof ApiError ? caught.message : t('errors.unexpected'));
    }
  });

  const saveTags = useMutation({
    mutationFn: (tagIds: string[]) =>
      apiRequest<TicketTagRef[]>(`/tickets/${id}/tags`, { method: 'PATCH', body: { tagIds } }),
    onSuccess: () => {
      setError(null);
      setNotice(t('tags.assigned'));
      refresh();
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const createTag = useMutation({
    mutationFn: async () => {
      const created = await apiRequest<TicketTagRef>('/tickets/tags', {
        method: 'POST',
        body: { name: newTag.trim() }
      });
      const current = (ticket.data?.tags ?? []).map((tag) => tag.id);
      await apiRequest<TicketTagRef[]>(`/tickets/${id}/tags`, {
        method: 'PATCH',
        body: { tagIds: [...current, created.id] }
      });
      return created;
    },
    onSuccess: () => {
      setError(null);
      setNewTag('');
      setNotice(t('tags.created'));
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

  const archive = useMutation({
    mutationFn: () => apiRequest<void>(`/tickets/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['tickets'] });
      void navigate('/tickets');
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const changePriority = useMutation({
    mutationFn: (priority: string) =>
      apiRequest(`/tickets/${id}/priority`, {
        method: 'PATCH',
        body: { priority, version: ticket.data?.version ?? 0 }
      }),
    onSuccess: () => {
      setError(null);
      setNotice(t('notices.priorityChanged'));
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
          {can('tickets.delete') && (
            <Button
              variant="ghost"
              size="sm"
              className="ms-auto gap-1.5"
              disabled={archive.isPending}
              onClick={() => {
                if (window.confirm(t('archive.confirm'))) archive.mutate();
              }}
            >
              <Archive className="size-4" aria-hidden="true" />
              {t('archive.action')}
            </Button>
          )}
          {can('tickets.update') && (
            <select
              aria-label={t('priority.change')}
              className="h-8 rounded-md border border-strong bg-surface-2 px-2 text-sm text-ink focus:border-primary-400 focus:outline-none"
              value={row.priority}
              onChange={(event) => changePriority.mutate(event.target.value)}
              disabled={changePriority.isPending}
            >
              {(['low', 'normal', 'high', 'urgent'] as const).map((value) => (
                <option key={value} value={value}>
                  {t(`priority.${value}`)}
                </option>
              ))}
            </select>
          )}
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-ink-muted">
          <Isolate>{row.ticketNumber}</Isolate>
          <span aria-hidden="true">·</span>
          <span dir="auto">{row.customerName}</span>
          <span aria-hidden="true">·</span>
          <span><Isolate dir="auto">{formatDate(row.createdAt, locale)}</Isolate></span>
        </p>
      </div>

      {notice && <p className="rounded-md bg-success-soft px-3 py-2 text-sm text-success">{notice}</p>}
      {error && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      {row.sla && (
        <Card>
          <CardHeader title={t('sla.title')} description={t('sla.policy', { name: row.sla.policyName })} />
          <CardBody>
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-xs text-ink-muted">{t('sla.firstResponse')}</dt>
                <dd className="mt-0.5 text-ink">
                  <Isolate dir="auto">{formatDateTime(row.sla.firstResponseDueAt, locale)}</Isolate>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-ink-muted">{t('sla.resolution')}</dt>
                <dd className="mt-0.5 text-ink">
                  <Isolate dir="auto">{formatDateTime(row.sla.resolutionDueAt, locale)}</Isolate>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-ink-muted">{t('sla.state')}</dt>
                <dd className="mt-0.5">
                  {row.sla.pausedAt ? (
                    <Badge tone="warning">{t('sla.paused')}</Badge>
                  ) : (
                    <Badge tone={row.sla.state === 'breached' ? 'danger' : row.sla.state === 'at_risk' ? 'warning' : 'success'}>
                      {t(`sla.states.${row.sla.state}`)}
                    </Badge>
                  )}
                </dd>
              </div>
            </dl>
            {row.sla.pausedAt && (
              <p className="mt-2 text-xs text-ink-muted">
                {row.sla.totalPausedSeconds > 0
                  ? t('sla.pausedSince', {
                      time: formatDateTime(row.sla.pausedAt, locale),
                      minutes: Math.round(row.sla.totalPausedSeconds / 60)
                    })
                  : t('sla.pausedNow', { time: formatDateTime(row.sla.pausedAt, locale) })}
              </p>
            )}
            <p className="mt-2 text-xs text-ink-muted">{t('sla.honest')}</p>
          </CardBody>
        </Card>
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
        <CardHeader title={t('tags.manage')} description={t('tags.manageBody')} />
        <CardBody className="space-y-3">
          {tagOptions.isLoading ? (
            <p className="text-sm text-ink-muted">{t('loading')}</p>
          ) : (tagOptions.data ?? []).length === 0 ? (
            <p className="text-sm text-ink-muted">{t('tags.empty')}</p>
          ) : (
            <ul className="flex flex-wrap gap-1.5">
              {(tagOptions.data ?? []).map((tag) => {
                const selected = row.tags.some((item) => item.id === tag.id);
                const disabled = !can('tickets.update') || saveTags.isPending;
                return (
                  <li key={tag.id}>
                    <button
                      type="button"
                      aria-pressed={selected}
                      disabled={disabled}
                      onClick={() => {
                        const current = row.tags.map((item) => item.id);
                        const next = selected ? current.filter((value) => value !== tag.id) : [...current, tag.id];
                        saveTags.mutate(next);
                      }}
                      className={
                        selected
                          ? 'inline-flex items-center gap-1.5 rounded-full border border-primary-400 bg-primary-50 px-2.5 py-1 text-xs font-medium text-primary-700 disabled:opacity-60'
                          : 'inline-flex items-center gap-1.5 rounded-full border border-subtle bg-surface-2 px-2.5 py-1 text-xs text-ink-2 hover:bg-surface disabled:opacity-60'
                      }
                    >
                      {tag.color && (
                        <span
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: tag.color }}
                          aria-hidden="true"
                        />
                      )}
                      {tag.name}
                      <span className="text-ink-muted" dir="ltr">
                        {tag.ticketCount}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {row.tags.length === 0 && <p className="text-xs text-ink-muted">{t('tags.none')}</p>}

          {can('tickets.update') && (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (newTag.trim()) createTag.mutate();
              }}
            >
              <label className="min-w-[180px] flex-1">
                <span className="mb-1 block text-xs font-medium text-ink-2">{t('tags.add')}</span>
                <input
                  className="h-8 w-full rounded-md border border-strong bg-surface-2 px-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-primary-400 focus:bg-surface focus:outline-none"
                  value={newTag}
                  maxLength={40}
                  placeholder={t('tags.namePlaceholder')}
                  onChange={(event) => setNewTag(event.target.value)}
                />
              </label>
              <Button type="submit" variant="secondary" size="sm" disabled={createTag.isPending || !newTag.trim()}>
                {t('tags.create')}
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
        <CardHeader title={t('detail.attachments')} description={t('detail.attachmentsBody')} />
        <CardBody className="space-y-3">
          {attachments.isLoading ? (
            <p className="text-sm text-ink-muted">{t('loading')}</p>
          ) : !attachments.data || attachments.data.length === 0 ? (
            <p className="text-sm text-ink-muted">{t('detail.noAttachments')}</p>
          ) : (
            <ul className="divide-y divide-subtle">
              {attachments.data.map((attachment) => (
                <li key={attachment.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <Paperclip className="size-4 text-ink-muted" aria-hidden="true" />
                  <a
                    className="min-w-0 flex-1 truncate text-primary-600 hover:underline"
                    href={`/api/v1/tickets/${id}/attachments/${attachment.id}/download`}
                    download
                  >
                    {attachment.originalName}
                  </a>
                  <span className="text-xs text-ink-muted" dir="ltr">
                    {Math.max(1, Math.round(attachment.sizeBytes / 1024))} KB
                  </span>
                  <span className="text-xs text-ink-muted"><Isolate dir="auto">{formatDate(attachment.createdAt, locale)}</Isolate></span>
                </li>
              ))}
            </ul>
          )}
          {can('tickets.attachment.upload') && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="ticket-attachment-input"
                type="file"
                className="sr-only"
                disabled={upload.isPending}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) upload.mutate(file);
                  event.target.value = '';
                }}
              />
              <label
                htmlFor="ticket-attachment-input"
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-strong bg-surface px-3 text-sm text-ink hover:bg-surface-2"
              >
                <Paperclip className="size-4" aria-hidden="true" />
                {t('detail.chooseFile')}
              </label>
              {upload.isPending && <span className="text-xs text-ink-muted">{t('detail.uploading')}</span>}
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('detail.activity')} description={t('detail.activityBody')} />
        <CardBody>
          {activity.isLoading ? (
            <p className="text-sm text-ink-muted">{t('loading')}</p>
          ) : !activity.data || activity.data.length === 0 ? (
            <p className="text-sm text-ink-muted">{t('detail.noActivity')}</p>
          ) : (
            <ul className="space-y-1.5">
              {activity.data.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
                  <span className="font-medium text-ink">{row.actorName ?? t('detail.system')}</span>
                  <span>{t(`activity.${row.action}`, { defaultValue: row.action })}</span>
                  {row.toValue && <span className="text-ink-muted">{t(`status.${row.toValue}`, { defaultValue: row.toValue })}</span>}
                  <span className="text-xs text-ink-muted"><Isolate dir="auto">{formatDate(row.createdAt, locale)}</Isolate></span>
                </li>
              ))}
            </ul>
          )}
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
                    <span><Isolate dir="auto">{formatDate(message.createdAt, locale)}</Isolate></span>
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
