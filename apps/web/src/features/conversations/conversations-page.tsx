import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, MessagesSquare, Paperclip, RotateCcw, Send, UserPlus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { apiGet, apiRequest, apiUpload, ApiError } from '@/lib/api';
import { formatDateTime, formatRelative } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { acquireRealtime, type RealtimeStatus } from '@/lib/realtime';
import { useUiStore } from '@/stores/ui.store';
import { useSession } from '@/features/auth/session';

interface ConversationRow {
  id: string;
  subject: string | null;
  status: string;
  channel: string;
  customerId: string | null;
  customerName: string | null;
  ticketId: string | null;
  ticketNumber: string | null;
  assignedMembershipId: string | null;
  assignedName: string | null;
  lastMessageAt: string;
  lastMessagePreview: string | null;
  messageCount: number;
  unreadCount: number;
  createdAt: string;
}

interface ConversationDetail extends ConversationRow {
  participants: { id: string; participantType: string; name: string }[];
}

interface ConversationList {
  items: ConversationRow[];
  total: number;
  unreadTotal: number;
}

interface MessageAttachment {
  id: string;
  fileId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}

interface ConversationMessage {
  id: string;
  senderType: string;
  senderName: string | null;
  senderMembershipId: string | null;
  body: string;
  messageType: string;
  clientMessageId: string | null;
  createdAt: string;
  editedAt: string | null;
  attachments?: MessageAttachment[];
}

interface CustomerOption {
  id: string;
  fullName: string;
}

const inputClass =
  'h-8 w-full rounded-md border border-strong bg-surface-2 px-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-primary-400 focus:bg-surface focus:outline-none';
const selectClass =
  'h-8 rounded-md border border-strong bg-surface-2 px-2 text-sm text-ink focus:border-primary-400 focus:outline-none';

function statusTone(status: string): 'success' | 'warning' | 'neutral' {
  if (status === 'open') return 'success';
  if (status === 'closed') return 'neutral';
  return 'warning';
}

export function ConversationsPage(): React.ReactElement {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t } = useTranslation('conversations');
  const locale = useUiStore((state) => state.locale);
  const { can, user, status: sessionStatus } = useSession();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [body, setBody] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newCustomerId, setNewCustomerId] = useState('');
  const [newSubject, setNewSubject] = useState('');
  const [liveStatus, setLiveStatus] = useState<RealtimeStatus>('connecting');
  const [typingName, setTypingName] = useState<string | null>(null);
  const activeIdRef = useRef<string | null>(id ?? null);
  const socketRef = useRef<{ join: (conversationId: string) => void; typing: (isTyping: boolean) => void } | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (status) params.set('status', status);
    if (unreadOnly) params.set('unreadOnly', 'true');
    return params.toString();
  }, [search, status, unreadOnly]);

  const conversations = useQuery({
    queryKey: ['conversations', query],
    queryFn: () => apiGet<ConversationList>(`/conversations${query ? `?${query}` : ''}`)
  });
  const detail = useQuery({
    queryKey: ['conversation', id],
    queryFn: () => apiGet<ConversationDetail>(`/conversations/${id}`),
    enabled: Boolean(id)
  });
  const messages = useQuery({
    queryKey: ['conversation-messages', id],
    queryFn: () => apiGet<{ items: ConversationMessage[]; hasMore: boolean }>(`/conversations/${id}/messages`),
    enabled: Boolean(id)
  });
  const customers = useQuery({
    queryKey: ['customers', 'options'],
    queryFn: () => apiGet<{ items: CustomerOption[] }>('/customers?limit=100'),
    enabled: can('conversations.create')
  });

  const describe = (caught: unknown): string => {
    if (caught instanceof ApiError) {
      if (caught.code === 'CONVERSATION_CLOSED') return t('errors.closed');
      if (caught.code === 'CONVERSATION_NOT_FOUND') return t('errors.notFound');
      return caught.message;
    }
    return t('errors.unexpected');
  };

  const markRead = useMutation({
    mutationFn: (input: { conversationId: string; lastMessageId: string | null }) =>
      apiRequest(`/conversations/${input.conversationId}/read`, {
        method: 'POST',
        body: { lastMessageId: input.lastMessageId }
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    }
  });

  const [pendingFiles, setPendingFiles] = useState<MessageAttachment[]>([]);
  const [uploadingName, setUploadingName] = useState<string | null>(null);

  const upload = useMutation({
    mutationFn: (file: File) =>
      apiUpload<MessageAttachment & { fileId: string }>(`/conversations/${id}/attachments`, file),
    onMutate: (file) => setUploadingName(file.name),
    onSuccess: (file) => {
      setPendingFiles((current) => [...current, file]);
      setError(null);
    },
    onError: (caught) => setError(describe(caught)),
    onSettled: () => setUploadingName(null)
  });

  interface OutboxMessage {
    clientMessageId: string;
    body: string;
    fileIds: string[];
    attachments: MessageAttachment[];
    status: 'sending' | 'failed';
  }

  const [outbox, setOutbox] = useState<OutboxMessage[]>([]);

  const send = useMutation({
    mutationFn: (item: OutboxMessage) =>
      apiRequest<{ message: ConversationMessage; duplicate: boolean }>(`/conversations/${id}/messages`, {
        method: 'POST',
        body: {
          body: item.body,
          clientMessageId: item.clientMessageId,
          ...(item.fileIds.length ? { fileIds: item.fileIds } : {})
        }
      }),
    onMutate: (item) => {
      setOutbox((current) => current.map((entry) => (entry.clientMessageId === item.clientMessageId ? { ...entry, status: 'sending' } : entry)));
    },
    onSuccess: (_result, item) => {
      setError(null);
      setOutbox((current) => current.filter((entry) => entry.clientMessageId !== item.clientMessageId));
      void queryClient.invalidateQueries({ queryKey: ['conversation-messages', id] });
      void queryClient.invalidateQueries({ queryKey: ['conversation', id] });
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    },
    onError: (caught, item) => {
      setError(describe(caught));
      // The bubble stays in the thread marked as failed, so the words are not lost.
      setOutbox((current) => current.map((entry) => (entry.clientMessageId === item.clientMessageId ? { ...entry, status: 'failed' } : entry)));
    }
  });

  const submitMessage = (): void => {
    const text = body.trim();
    if (!text) return;
    const item: OutboxMessage = {
      clientMessageId: `${user?.membership.id ?? 'member'}-${Date.now()}`,
      body: text,
      fileIds: pendingFiles.map((file) => file.fileId),
      attachments: pendingFiles,
      status: 'sending'
    };
    setOutbox((current) => [...current, item]);
    setBody('');
    setPendingFiles([]);
    send.mutate(item);
  };

  const assignToMe = useMutation({
    mutationFn: () =>
      apiRequest(`/conversations/${id}/assign`, {
        method: 'POST',
        body: { membershipId: user?.membership.id ?? null }
      }),
    onSuccess: () => {
      setError(null);
      setNotice(t('notices.assigned'));
      void queryClient.invalidateQueries({ queryKey: ['conversation', id] });
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    },
    onError: (caught) => setError(describe(caught))
  });

  const close = useMutation({
    mutationFn: () => apiRequest(`/conversations/${id}/close`, { method: 'POST' }),
    onSuccess: () => {
      setError(null);
      setNotice(t('notices.closed'));
      void queryClient.invalidateQueries({ queryKey: ['conversation', id] });
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    },
    onError: (caught) => setError(describe(caught))
  });

  const start = useMutation({
    mutationFn: () =>
      apiRequest<ConversationDetail>('/conversations', {
        method: 'POST',
        body: { customerId: newCustomerId || null, subject: newSubject.trim() || null }
      }),
    onSuccess: (created) => {
      setError(null);
      setNotice(t('notices.created'));
      setNewCustomerId('');
      setNewSubject('');
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      navigate(`/conversations/${created.id}`);
    },
    onError: (caught) => setError(describe(caught))
  });

  // Opening a thread marks it read for this member, and the list behind it refreshes.
  useEffect(() => {
    if (!id) return;
    const last = messages.data?.items.at(-1)?.id ?? null;
    if (messages.isSuccess) markRead.mutate({ conversationId: id, lastMessageId: last });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, messages.isSuccess, messages.data?.items.length]);

  useEffect(() => {
    if (id && messages.isSuccess) bottomRef.current?.scrollIntoView({ block: 'nearest' });
  }, [id, messages.isSuccess, messages.data?.items.length]);

  // A bubble still in the outbox is not in the server page yet, so it needs its own scroll.
  useEffect(() => {
    if (outbox.length > 0) bottomRef.current?.scrollIntoView({ block: 'nearest' });
  }, [outbox.length]);

  // One live connection for the whole screen: new messages, typing and read receipts
  // arrive without a reload, and the banner tells the truth when the socket drops.
  useEffect(() => {
    if (sessionStatus !== 'authenticated') return undefined;
    const connection = acquireRealtime({
      onStatus: (next) => setLiveStatus(next),
      onReady: () => {
        // Rooms can only be joined once the server has authenticated this socket.
        if (activeIdRef.current) connection.socket.emit('conversation:join', { conversationId: activeIdRef.current });
      },
      onMessage: (payload) => {
        void queryClient.invalidateQueries({ queryKey: ['conversation-messages', payload.conversationId] });
        void queryClient.invalidateQueries({ queryKey: ['conversations'] });
        void queryClient.invalidateQueries({ queryKey: ['conversation', payload.conversationId] });
      },
      onTyping: (payload) => {
        if (payload.userId === user?.id) return;
        setTypingName(payload.isTyping ? t('realtime.typing', { name: payload.userName ?? t('details.agent') }) : null);
        if (payload.isTyping) window.setTimeout(() => setTypingName(null), 4000);
      },
      onRead: () => {
        void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      },
      onConversationUpdated: () => {
        void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      }
    });
    // A reconnect starts with no rooms: every time the socket comes back, the open
    // conversation is joined again, otherwise live events would silently stop arriving.
    connection.socket.on('connect', () => {
      if (activeIdRef.current) connection.socket.emit('conversation:join', { conversationId: activeIdRef.current });
    });
    socketRef.current = {
      join: (conversationId) => {
        connection.socket.emit('conversation:join', { conversationId });
      },
      typing: (isTyping) => {
        if (!id) return;
        connection.socket.emit(isTyping ? 'typing:start' : 'typing:stop', { conversationId: id });
      }
    };
    return () => {
      socketRef.current = null;
      connection.release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionStatus, user?.id]);

  useEffect(() => {
    activeIdRef.current = id ?? null;
    if (id && liveStatus === 'online') socketRef.current?.join(id);
  }, [id, liveStatus]);

  const rows = conversations.data?.items ?? [];
  const thread = detail.data;
  const isClosed = thread?.status === 'closed' || thread?.status === 'archived';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-ink">{t('title')}</h1>
          <p className="mt-1 text-sm text-ink-muted">{t('subtitle')}</p>
        </div>
        {conversations.data && (
          <p className="text-xs text-ink-muted">
            <span className={liveStatus === 'online' ? 'me-2 text-success' : 'me-2 text-ink-muted'}>
              ● {liveStatus === 'online' ? t('realtime.online') : t('realtime.connecting')}
            </span>
            {t('list.count', { count: conversations.data.total })}
            {conversations.data.unreadTotal > 0 && <span className="ms-2 text-primary-600">{conversations.data.unreadTotal} •</span>}
          </p>
        )}
      </div>

      {liveStatus !== 'online' && (
        <p className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
          {liveStatus === 'connecting' ? t('realtime.connecting') : t('realtime.offline')}
        </p>
      )}
      {notice && <p className="rounded-md bg-success-soft px-3 py-2 text-sm text-success">{notice}</p>}
      {error && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="grid gap-3 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)_minmax(0,260px)]">
        <Card className={id ? 'hidden lg:block' : ''}>
          <CardHeader title={t('list.title')} />
          <CardBody className="space-y-2">
            <input
              className={inputClass}
              value={search}
              placeholder={t('list.searchPlaceholder')}
              onChange={(event) => setSearch(event.target.value)}
              aria-label={t('list.search')}
            />
            <div className="flex flex-wrap items-center gap-2">
              <select className={selectClass} value={status} onChange={(event) => setStatus(event.target.value)}>
                <option value="">{t('status.all')}</option>
                <option value="open">{t('status.open')}</option>
                <option value="closed">{t('status.closed')}</option>
                <option value="archived">{t('status.archived')}</option>
              </select>
              <label className="flex items-center gap-2 text-sm text-ink-2">
                <input type="checkbox" checked={unreadOnly} onChange={(event) => setUnreadOnly(event.target.checked)} />
                {t('list.unreadOnly')}
              </label>
            </div>

            {conversations.isLoading ? (
              <p className="text-sm text-ink-muted">{t('loading')}</p>
            ) : rows.length === 0 ? (
              <EmptyState
                icon={<MessagesSquare className="size-5" aria-hidden="true" />}
                title={t('list.empty')}
                body={search || status || unreadOnly ? t('list.emptyFiltered') : t('subtitle')}
              />
            ) : (
              <ul className="divide-y divide-subtle">
                {rows.map((row) => (
                  <li key={row.id}>
                    <Link
                      to={`/conversations/${row.id}`}
                      className={
                        row.id === id
                          ? 'block rounded-md bg-primary-50 px-2 py-2 dark:bg-primary-900/30'
                          : 'block rounded-md px-2 py-2 hover:bg-surface-2'
                      }
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="min-w-0 truncate text-sm font-medium text-ink">
                          {row.customerName ?? row.subject ?? t('list.untitled')}
                        </p>
                        {row.unreadCount > 0 && (
                          <span className="shrink-0 rounded-full bg-primary-500 px-1.5 text-xs font-medium text-on-primary" dir="ltr">
                            {row.unreadCount}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-ink-muted">
                        {row.lastMessagePreview ?? t('list.noMessages')}
                      </p>
                      <div className="mt-1 flex items-center gap-2 text-xs text-ink-muted">
                        <Badge tone={statusTone(row.status)}>{t(`status.${row.status}`)}</Badge>
                        <span>{formatRelative(row.lastMessageAt, locale)}</span>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}

            {can('conversations.create') && (
              <form
                className="space-y-2 border-t border-subtle pt-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  start.mutate();
                }}
              >
                <p className="text-xs font-medium text-ink-2">{t('actions.new')}</p>
                <select
                  className={selectClass}
                  value={newCustomerId}
                  onChange={(event) => setNewCustomerId(event.target.value)}
                  aria-label={t('actions.customer')}
                >
                  <option value="">{t('actions.pickCustomer')}</option>
                  {(customers.data?.items ?? []).map((customer) => (
                    <option key={customer.id} value={customer.id}>
                      {customer.fullName}
                    </option>
                  ))}
                </select>
                <input
                  className={inputClass}
                  value={newSubject}
                  placeholder={t('actions.subject')}
                  onChange={(event) => setNewSubject(event.target.value)}
                  aria-label={t('actions.subject')}
                />
                <Button type="submit" variant="secondary" size="sm" disabled={start.isPending || !newCustomerId}>
                  {t('actions.start')}
                </Button>
              </form>
            )}
          </CardBody>
        </Card>

        <Card className={id ? '' : 'hidden lg:block'}>
          {!id ? (
            <CardBody>
              <p className="text-sm text-ink-muted">{t('thread.pick')}</p>
            </CardBody>
          ) : detail.isLoading ? (
            <CardBody>
              <p className="text-sm text-ink-muted">{t('loading')}</p>
            </CardBody>
          ) : detail.isError || !thread ? (
            <CardBody>
              <p className="text-sm text-danger">{t('errors.notFound')}</p>
              <Link to="/conversations" className="mt-2 inline-block text-sm text-primary-600 hover:underline">
                {t('thread.back')}
              </Link>
            </CardBody>
          ) : (
            <>
              <CardHeader
                title={thread.customerName ?? thread.subject ?? t('list.untitled')}
                description={thread.subject ?? undefined}
                action={
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={statusTone(thread.status)}>{t(`status.${thread.status}`)}</Badge>
                    {can('conversations.assign') && thread.assignedMembershipId !== user?.membership.id && (
                      <Button variant="secondary" size="sm" className="gap-1.5" onClick={() => assignToMe.mutate()} disabled={assignToMe.isPending}>
                        <UserPlus className="size-4" />
                        {t('actions.assignToMe')}
                      </Button>
                    )}
                    {can('conversations.close') && !isClosed && (
                      <Button variant="secondary" size="sm" onClick={() => close.mutate()} disabled={close.isPending}>
                        {t('actions.close')}
                      </Button>
                    )}
                  </div>
                }
              />
              <CardBody className="space-y-3">
                <Link to="/conversations" className="inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink lg:hidden">
                  <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
                  {t('thread.back')}
                </Link>

                <div className="max-h-[420px] space-y-2 overflow-y-auto">
                  {messages.isLoading ? (
                    <p className="text-sm text-ink-muted">{t('loading')}</p>
                  ) : (messages.data?.items.length ?? 0) === 0 ? (
                    <p className="text-sm text-ink-muted">{t('list.noMessages')}</p>
                  ) : (
                    messages.data?.items.map((message) => {
                      const mine = message.senderType === 'membership' && message.senderMembershipId === user?.membership.id;
                      return (
                        <div key={message.id} className={mine ? 'flex justify-end' : 'flex justify-start'}>
                          <div
                            className={
                              mine
                                ? 'max-w-[85%] rounded-lg bg-primary-50 px-3 py-2 text-sm text-ink dark:bg-primary-900/40'
                                : 'max-w-[85%] rounded-lg border border-subtle bg-surface-2 px-3 py-2 text-sm text-ink'
                            }
                          >
                            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                              <span className="font-medium text-ink-2">
                                {mine ? t('thread.you') : (message.senderName ?? t('details.customer'))}
                              </span>
                              <span><Isolate dir="auto">{formatDateTime(message.createdAt, locale)}</Isolate></span>
                            </div>
                            <p className="mt-1 whitespace-pre-line">{message.body}</p>
                            {(message.attachments?.length ?? 0) > 0 && (
                              <ul className="mt-1.5 space-y-1">
                                {message.attachments?.map((file) => (
                                  <li key={file.id}>
                                    <a
                                      href={`/api/v1/conversations/${id}/attachments/${file.id}/download`}
                                      className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-subtle bg-surface px-2 py-1 text-xs text-primary-700 hover:border-primary-300 dark:text-primary-200"
                                      download={file.originalName}
                                      aria-label={t('thread.download', { name: file.originalName })}
                                    >
                                      <Paperclip className="size-3.5 shrink-0" aria-hidden="true" />
                                      <span className="truncate">{file.originalName}</span>
                                      <span className="shrink-0 text-ink-muted" dir="ltr">
                                        {Math.max(1, Math.round(file.sizeBytes / 1024))} KB
                                      </span>
                                    </a>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                  {outbox.map((item) => (
                    <div key={item.clientMessageId} className="flex justify-end">
                      <div
                        className={
                          item.status === 'failed'
                            ? 'max-w-[85%] rounded-lg border border-danger bg-danger-soft px-3 py-2 text-sm text-ink'
                            : 'max-w-[85%] rounded-lg bg-primary-50 px-3 py-2 text-sm text-ink opacity-70 dark:bg-primary-900/40'
                        }
                      >
                        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                          <span className="font-medium text-ink-2">{t('thread.you')}</span>
                          <span>{item.status === 'sending' ? t('thread.sending') : t('thread.failed')}</span>
                        </div>
                        <p className="mt-1 whitespace-pre-line">{item.body}</p>
                        {item.attachments.length > 0 && (
                          <p className="mt-1 text-xs text-ink-muted">{item.attachments.map((file) => file.originalName).join(' · ')}</p>
                        )}
                        {item.status === 'failed' && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="mt-1 gap-1.5 text-danger"
                            onClick={() => send.mutate(item)}
                            disabled={send.isPending}
                          >
                            <RotateCcw className="size-3.5" aria-hidden="true" />
                            {t('thread.retry')}
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                  <div ref={bottomRef} />
                </div>

                {isClosed ? (
                  <p className="rounded-md bg-surface-2 px-3 py-2 text-sm text-ink-muted">{t('thread.closed')}</p>
                ) : (
                  <form
                    className="space-y-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      submitMessage();
                    }}
                  >
                    {typingName && <p className="text-xs text-ink-muted">{typingName}</p>}
                    <textarea
                      className="w-full rounded-md border border-strong bg-surface-2 px-2.5 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-primary-400 focus:bg-surface focus:outline-none"
                      rows={3}
                      value={body}
                      placeholder={t('thread.placeholder')}
                      onChange={(event) => {
                        setBody(event.target.value);
                        socketRef.current?.typing(event.target.value.length > 0);
                      }}
                      disabled={!can('conversations.create')}
                    />
                    {(pendingFiles.length > 0 || uploadingName) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {pendingFiles.map((file) => (
                          <span
                            key={file.id}
                            className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-subtle bg-surface-2 px-2 py-1 text-xs text-ink-2"
                          >
                            <Paperclip className="size-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">{file.originalName}</span>
                            <button
                              type="button"
                              className="rounded p-0.5 text-ink-muted hover:text-ink"
                              aria-label={t('thread.removeAttachment', { name: file.originalName })}
                              onClick={() => setPendingFiles((current) => current.filter((item) => item.id !== file.id))}
                            >
                              <X className="size-3.5" />
                            </button>
                          </span>
                        ))}
                        {uploadingName && <span className="text-xs text-ink-muted">{t('thread.uploading', { name: uploadingName })}</span>}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <label
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-ink-2 hover:bg-surface-2"
                        aria-label={t('thread.attach')}
                        title={t('thread.attach')}
                      >
                        <Paperclip className="size-4" aria-hidden="true" />
                        <input
                          type="file"
                          className="hidden"
                          multiple
                          onChange={(event) => {
                            const files = [...(event.target.files ?? [])];
                            files.forEach((file) => upload.mutate(file));
                            event.target.value = '';
                          }}
                          disabled={!can('conversations.create')}
                        />
                      </label>
                      <Button type="submit" variant="primary" size="sm" className="gap-1.5" disabled={send.isPending || !body.trim() || Boolean(uploadingName)}>
                        <Send className="size-4" />
                        {t('thread.send')}
                      </Button>
                    </div>
                  </form>
                )}
              </CardBody>
            </>
          )}
        </Card>

        <Card className="hidden lg:block">
          <CardHeader title={t('details.title')} />
          <CardBody className="space-y-2 text-sm">
            {!thread ? (
              <p className="text-ink-muted">{t('thread.pick')}</p>
            ) : (
              <dl className="space-y-2">
                <div>
                  <dt className="text-xs text-ink-muted">{t('details.customer')}</dt>
                  <dd className="text-ink">{thread.customerName ?? t('details.noCustomer')}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-muted">{t('details.ticket')}</dt>
                  <dd className="text-ink">
                    {thread.ticketId ? (
                      <Link to={`/tickets/${thread.ticketId}`} className="text-primary-600 hover:underline" dir="ltr">
                        {thread.ticketNumber}
                      </Link>
                    ) : (
                      t('details.noTicket')
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-muted">{t('details.agent')}</dt>
                  <dd className="text-ink">{thread.assignedName ?? t('details.noAgent')}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-muted">{t('details.channel')}</dt>
                  <dd className="text-ink">{t(`channel.${thread.channel}`)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-muted">{t('details.messages')}</dt>
                  <dd className="text-ink">{thread.messageCount}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-muted">{t('details.created')}</dt>
                  <dd className="text-ink"><Isolate dir="auto">{formatDateTime(thread.createdAt, locale)}</Isolate></dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-muted">{t('details.participants')}</dt>
                  <dd className="text-ink">{thread.participants.map((person) => person.name).join(' · ')}</dd>
                </div>
              </dl>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
