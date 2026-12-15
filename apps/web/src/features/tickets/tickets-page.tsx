import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Download, Save, Ticket as TicketIcon, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { apiGet, apiRequest, downloadFile, ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useUiStore } from '@/stores/ui.store';
import { useSession } from '@/features/auth/session';

export interface TicketTagRef {
  id: string;
  name: string;
  color: string | null;
}

export interface TicketTagOption extends TicketTagRef {
  ticketCount: number;
}

export function TagChips({ tags }: { tags: TicketTagRef[] }): React.ReactElement | null {
  if (tags.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {tags.map((tag) => (
        <span
          key={tag.id}
          className="inline-flex items-center gap-1 rounded-full border border-subtle bg-surface-2 px-2 py-0.5 text-xs text-ink-2"
        >
          {tag.color && (
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: tag.color }}
              aria-hidden="true"
            />
          )}
          <span className="truncate">{tag.name}</span>
        </span>
      ))}
    </span>
  );
}

export interface TicketRow {
  id: string;
  ticketNumber: string;
  subject: string;
  status: string;
  priority: string;
  customerId: string;
  customerName: string;
  departmentId: string | null;
  assignedMembershipId: string | null;
  lastActivityAt: string;
  createdAt: string;
  messageCount: number;
  version: number;
  tags: TicketTagRef[];
}

interface TicketList {
  items: TicketRow[];
  total: number;
}

interface CustomerOption {
  id: string;
  fullName: string;
}

interface DepartmentOption {
  id: string;
  name: string;
}

interface MemberOption {
  membershipId: string;
  fullName: string;
  status: string;
}

interface SavedFilterRow {
  id: string;
  name: string;
  query: {
    search?: string;
    status?: string;
    priority?: string;
    departmentId?: string;
    assignedToMe?: boolean;
    tagId?: string;
  };
  createdAt: string;
}

interface BulkResult {
  updated: string[];
  failed: Array<{ id: string; code: string; message: string }>;
}

const inputClass =
  'h-8 w-full rounded-md border border-strong bg-surface-2 px-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-primary-400 focus:bg-surface focus:outline-none';
const selectClass =
  'h-8 rounded-md border border-strong bg-surface-2 px-2 text-sm text-ink focus:border-primary-400 focus:outline-none';

export const TICKET_STATUSES = ['open', 'in_progress', 'pending', 'resolved', 'closed', 'reopened'] as const;

export function statusTone(status: string): 'success' | 'warning' | 'danger' | 'primary' | 'neutral' {
  if (status === 'resolved' || status === 'closed') return 'success';
  if (status === 'pending') return 'warning';
  if (status === 'reopened') return 'danger';
  if (status === 'in_progress') return 'primary';
  return 'neutral';
}

export function priorityTone(priority: string): 'danger' | 'warning' | 'neutral' {
  if (priority === 'urgent' || priority === 'high') return 'danger';
  if (priority === 'normal') return 'warning';
  return 'neutral';
}

const emptyForm = { subject: '', description: '', customerId: '', departmentId: '', priority: 'normal' as const };

export function TicketsPage(): React.ReactElement {
  const { t } = useTranslation('tickets');
  const locale = useUiStore((state) => state.locale);
  const { can } = useSession();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [assignedToMe, setAssignedToMe] = useState(false);
  const [tagId, setTagId] = useState('');
  const [selected, setSelected] = useState<Record<string, true>>({});
  const [bulkAction, setBulkAction] = useState<'assign' | 'status' | 'priority' | 'department'>('assign');
  const [bulkValue, setBulkValue] = useState('');
  const [filterName, setFilterName] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (status) params.set('status', status);
    if (priority) params.set('priority', priority);
    if (departmentId) params.set('departmentId', departmentId);
    if (assignedToMe) params.set('assignedToMe', 'true');
    if (tagId) params.set('tagId', tagId);
    return params.toString();
  }, [search, status, priority, departmentId, assignedToMe, tagId]);

  const tickets = useQuery({
    queryKey: ['tickets', query],
    queryFn: () => apiGet<TicketList>(`/tickets${query ? `?${query}` : ''}`)
  });
  const customers = useQuery({
    queryKey: ['customers', 'options'],
    queryFn: () => apiGet<{ items: CustomerOption[] }>('/customers?limit=100'),
    enabled: can('tickets.create')
  });
  const tags = useQuery({
    queryKey: ['ticket-tags'],
    queryFn: () => apiGet<TicketTagOption[]>('/tickets/tags'),
    enabled: can('tickets.view')
  });
  const departments = useQuery({
    queryKey: ['departments'],
    queryFn: () => apiGet<DepartmentOption[]>('/departments'),
    enabled: can('tickets.create') || can('tickets.transfer')
  });
  const members = useQuery({
    queryKey: ['users', 'options'],
    queryFn: () => apiGet<MemberOption[]>('/users'),
    enabled: can('tickets.assign')
  });
  const savedFilters = useQuery({
    queryKey: ['ticket-filters'],
    queryFn: () => apiGet<SavedFilterRow[]>('/tickets/filters'),
    enabled: can('tickets.view')
  });

  const applySavedFilter = (row: SavedFilterRow): void => {
    setSearch(row.query.search ?? '');
    setStatus(row.query.status ?? '');
    setPriority(row.query.priority ?? '');
    setDepartmentId(row.query.departmentId ?? '');
    setTagId(row.query.tagId ?? '');
    setAssignedToMe(Boolean(row.query.assignedToMe));
  };

  const saveFilter = useMutation({
    mutationFn: () =>
      apiRequest<SavedFilterRow>('/tickets/filters', {
        method: 'POST',
        body: {
          name: filterName.trim(),
          query: {
            ...(search.trim() ? { search: search.trim() } : {}),
            ...(status ? { status } : {}),
            ...(priority ? { priority } : {}),
            ...(departmentId ? { departmentId } : {}),
            ...(tagId ? { tagId } : {}),
            ...(assignedToMe ? { assignedToMe: true } : {})
          }
        }
      }),
    onSuccess: (row) => {
      setError(null);
      setNotice(t('filters.saved', { name: row.name }));
      setFilterName('');
      void queryClient.invalidateQueries({ queryKey: ['ticket-filters'] });
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const removeFilter = useMutation({
    mutationFn: (id: string) => apiRequest<void>(`/tickets/filters/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setError(null);
      setNotice(t('filters.removed'));
      void queryClient.invalidateQueries({ queryKey: ['ticket-filters'] });
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const bulk = useMutation({
    mutationFn: () => {
      const ticketIds = Object.keys(selected);
      const body =
        bulkAction === 'assign'
          ? { action: 'assign', ticketIds, membershipId: bulkValue || null }
          : bulkAction === 'status'
            ? { action: 'status', ticketIds, status: bulkValue }
            : bulkAction === 'priority'
              ? { action: 'priority', ticketIds, priority: bulkValue }
              : { action: 'department', ticketIds, departmentId: bulkValue || null };
      return apiRequest<BulkResult>('/tickets/bulk', { method: 'POST', body });
    },
    onSuccess: (result) => {
      setError(null);
      setNotice(
        result.failed.length === 0
          ? t('bulk.done', { count: result.updated.length })
          : t('bulk.partial', { count: result.updated.length, failed: result.failed.length })
      );
      setSelected({});
      setBulkValue('');
      void queryClient.invalidateQueries({ queryKey: ['tickets'] });
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const describe = (caught: unknown): string => {
    if (caught instanceof ApiError) {
      if (caught.code === 'CUSTOMER_NOT_FOUND') return t('errors.customerRequired');
      return caught.message;
    }
    return t('errors.unexpected');
  };

  const create = useMutation({
    mutationFn: () =>
      apiRequest<TicketRow>('/tickets', {
        method: 'POST',
        body: {
          subject: form.subject,
          description: form.description,
          customerId: form.customerId,
          departmentId: form.departmentId || null,
          priority: form.priority
        }
      }),
    onSuccess: (row) => {
      setError(null);
      setNotice(t('notices.created', { number: row.ticketNumber }));
      setForm(emptyForm);
      void queryClient.invalidateQueries({ queryKey: ['tickets'] });
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const rows = tickets.data?.items ?? [];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">{t('title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('subtitle')}</p>
      </div>

      {notice && <p className="rounded-md bg-success-soft px-3 py-2 text-sm text-success">{notice}</p>}
      {error && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <Card>
        <CardHeader title={t('list.title')} description={t('list.count', { count: tickets.data?.total ?? 0 })} />
        <CardBody className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-[200px] flex-1">
              <span className="mb-1 block text-xs font-medium text-ink-2">{t('list.search')}</span>
              <input
                className={inputClass}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t('list.searchPlaceholder')}
              />
            </label>
            <label>
              <span className="mb-1 block text-xs font-medium text-ink-2">{t('list.status')}</span>
              <select className={selectClass} value={status} onChange={(event) => setStatus(event.target.value)}>
                <option value="">{t('status.all')}</option>
                {TICKET_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {t(`status.${value}`)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="mb-1 block text-xs font-medium text-ink-2">{t('list.priority')}</span>
              <select className={selectClass} value={priority} onChange={(event) => setPriority(event.target.value)}>
                <option value="">{t('list.allPriorities')}</option>
                <option value="low">{t('priority.low')}</option>
                <option value="normal">{t('priority.normal')}</option>
                <option value="high">{t('priority.high')}</option>
                <option value="urgent">{t('priority.urgent')}</option>
              </select>
            </label>
            <label>
              <span className="mb-1 block text-xs font-medium text-ink-2">{t('list.department')}</span>
              <select className={selectClass} value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
                <option value="">{t('list.allDepartments')}</option>
                {(departments.data ?? []).map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="mb-1 block text-xs font-medium text-ink-2">{t('list.tag')}</span>
              <select className={selectClass} value={tagId} onChange={(event) => setTagId(event.target.value)}>
                <option value="">{t('list.allTags')}</option>
                {(tags.data ?? []).map((tag) => (
                  <option key={tag.id} value={tag.id}>
                    {tag.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex h-8 items-center gap-2 text-sm text-ink-2">
              <input type="checkbox" checked={assignedToMe} onChange={(event) => setAssignedToMe(event.target.checked)} />
              {t('list.assignedToMe')}
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-subtle pt-3">
            <label className="min-w-[180px]">
              <span className="mb-1 block text-xs font-medium text-ink-2">{t('filters.title')}</span>
              <select
                className={selectClass}
                value=""
                onChange={(event) => {
                  const row = (savedFilters.data ?? []).find((filter) => filter.id === event.target.value);
                  if (row) applySavedFilter(row);
                }}
              >
                <option value="">{t('filters.pick')}</option>
                {(savedFilters.data ?? []).map((filter) => (
                  <option key={filter.id} value={filter.id}>
                    {filter.name}
                  </option>
                ))}
              </select>
            </label>
            {can('tickets.filters.save') && (
              <>
                <label className="min-w-[180px] flex-1">
                  <span className="mb-1 block text-xs font-medium text-ink-2">{t('filters.saveAs')}</span>
                  <input
                    className={inputClass}
                    value={filterName}
                    onChange={(event) => setFilterName(event.target.value)}
                    placeholder={t('filters.namePlaceholder')}
                  />
                </label>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="gap-1.5"
                  disabled={!filterName.trim() || saveFilter.isPending}
                  onClick={() => saveFilter.mutate()}
                >
                  <Save className="size-4" aria-hidden="true" />
                  {t('filters.save')}
                </Button>
              </>
            )}
            {(savedFilters.data ?? []).length > 0 && can('tickets.filters.save') && (
              <div className="flex items-end gap-1">
                {(savedFilters.data ?? []).map((filter) => (
                  <Button
                    key={filter.id}
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={t('filters.deleteOne', { name: filter.name })}
                    onClick={() => removeFilter.mutate(filter.id)}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </Button>
                ))}
              </div>
            )}
            {can('tickets.export') && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="ms-auto gap-1.5"
                onClick={() => void downloadFile(`/tickets/export.csv${query ? `?${query}` : ''}`)}
              >
                <Download className="size-4" aria-hidden="true" />
                {t('export.csv')}
              </Button>
            )}
          </div>

          {Object.keys(selected).length > 0 && can('tickets.bulk') && (
            <div className="flex flex-wrap items-end gap-2 rounded-md bg-primary-50 px-3 py-2">
              <p className="self-center text-sm font-medium text-primary-700">
                {t('bulk.selected', { count: Object.keys(selected).length })}
              </p>
              <select
                className={selectClass}
                aria-label={t('bulk.action')}
                value={bulkAction}
                onChange={(event) => {
                  setBulkAction(event.target.value as typeof bulkAction);
                  setBulkValue('');
                }}
              >
                <option value="assign">{t('bulk.assign')}</option>
                <option value="status">{t('bulk.status')}</option>
                <option value="priority">{t('bulk.priority')}</option>
                <option value="department">{t('bulk.department')}</option>
              </select>
              <select
                className={selectClass}
                aria-label={t('bulk.value')}
                value={bulkValue}
                onChange={(event) => setBulkValue(event.target.value)}
              >
                <option value="">{t('bulk.pick')}</option>
                {bulkAction === 'assign' && (
                  <>
                    <option value="">{t('bulk.unassign')}</option>
                    {(members.data ?? []).map((member) => (
                      <option key={member.membershipId} value={member.membershipId}>
                        {member.fullName}
                      </option>
                    ))}
                  </>
                )}
                {bulkAction === 'status' &&
                  TICKET_STATUSES.map((value) => (
                    <option key={value} value={value}>
                      {t(`status.${value}`)}
                    </option>
                  ))}
                {bulkAction === 'priority' &&
                  ['low', 'normal', 'high', 'urgent'].map((value) => (
                    <option key={value} value={value}>
                      {t(`priority.${value}`)}
                    </option>
                  ))}
                {bulkAction === 'department' && (
                  <>
                    <option value="">{t('bulk.noDepartment')}</option>
                    {(departments.data ?? []).map((department) => (
                      <option key={department.id} value={department.id}>
                        {department.name}
                      </option>
                    ))}
                  </>
                )}
              </select>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={bulk.isPending || (bulkAction !== 'assign' && !bulkValue)}
                onClick={() => bulk.mutate()}
              >
                {bulk.isPending ? t('bulk.working') : t('bulk.apply')}
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setSelected({})}>
                {t('bulk.clear')}
              </Button>
            </div>
          )}

          {tickets.isLoading ? (
            <p className="text-sm text-ink-muted">{t('loading')}</p>
          ) : rows.length === 0 ? (
            <EmptyState
              icon={<TicketIcon className="size-5" aria-hidden="true" />}
              title={t('empty.title')}
              body={search || status || assignedToMe || tagId ? t('empty.filtered') : t('empty.body')}
            />
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[820px] text-start text-sm">
                  <thead className="bg-surface-2 text-xs uppercase tracking-wide text-ink-muted">
                    <tr>
                      {can('tickets.bulk') && (
                        <th className="px-4 py-2 text-start font-medium">
                          <input
                            type="checkbox"
                            aria-label={t('bulk.selectAll')}
                            checked={rows.length > 0 && rows.every((row) => selected[row.id])}
                            onChange={(event) =>
                              setSelected(
                                event.target.checked
                                  ? Object.fromEntries(rows.map((row) => [row.id, true as const]))
                                  : {}
                              )
                            }
                          />
                        </th>
                      )}
                      <th className="px-4 py-2 text-start font-medium">{t('columns.ticket')}</th>
                      <th className="px-4 py-2 text-start font-medium">{t('columns.tags')}</th>
                      <th className="px-4 py-2 text-start font-medium">{t('columns.customer')}</th>
                      <th className="px-4 py-2 text-start font-medium">{t('columns.status')}</th>
                      <th className="px-4 py-2 text-start font-medium">{t('columns.priority')}</th>
                      <th className="px-4 py-2 text-start font-medium">{t('columns.messages')}</th>
                      <th className="px-4 py-2 text-start font-medium">{t('columns.activity')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-subtle">
                    {rows.map((row) => (
                      <tr key={row.id}>
                        {can('tickets.bulk') && (
                          <td className="px-4 py-2.5">
                            <input
                              type="checkbox"
                              aria-label={t('bulk.selectOne', { number: row.ticketNumber })}
                              checked={Boolean(selected[row.id])}
                              onChange={(event) =>
                                setSelected((current) => {
                                  const next = { ...current };
                                  if (event.target.checked) next[row.id] = true;
                                  else delete next[row.id];
                                  return next;
                                })
                              }
                            />
                          </td>
                        )}
                        <td className="px-4 py-2.5">
                          <Link to={`/tickets/${row.id}`} className="font-medium text-primary-600 hover:underline">
                            {row.subject}
                          </Link>
                          <p className="text-xs text-ink-muted" dir="ltr">
                            <Isolate>{row.ticketNumber}</Isolate>
                          </p>
                        </td>
                        <td className="px-4 py-2.5">
                          {row.tags.length === 0 ? (
                            <span className="text-xs text-ink-muted">{t('tags.none')}</span>
                          ) : (
                            <TagChips tags={row.tags} />
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-ink-2">{row.customerName}</td>
                        <td className="px-4 py-2.5">
                          <Badge tone={statusTone(row.status)}>{t(`status.${row.status}`)}</Badge>
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge tone={priorityTone(row.priority)}>{t(`priority.${row.priority}`)}</Badge>
                        </td>
                        <td className="px-4 py-2.5 text-ink-muted">{row.messageCount}</td>
                        <td className="px-4 py-2.5 text-ink-muted"><Isolate dir="auto">{formatDate(row.lastActivityAt, locale)}</Isolate></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul className="divide-y divide-subtle md:hidden">
                {rows.map((row) => (
                  <li key={row.id} className="min-w-0 py-3">
                    {can('tickets.bulk') && (
                      <input
                        type="checkbox"
                        className="mb-1"
                        aria-label={t('bulk.selectOne', { number: row.ticketNumber })}
                        checked={Boolean(selected[row.id])}
                        onChange={(event) =>
                          setSelected((current) => {
                            const next = { ...current };
                            if (event.target.checked) next[row.id] = true;
                            else delete next[row.id];
                            return next;
                          })
                        }
                      />
                    )}
                    <Link to={`/tickets/${row.id}`} className="block min-w-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <p className="min-w-0 truncate font-medium text-primary-600">{row.subject}</p>
                        <Badge tone={statusTone(row.status)}>{t(`status.${row.status}`)}</Badge>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-ink-muted" dir="ltr">
                        <Isolate>{row.ticketNumber}</Isolate>
                      </p>
                      <p className="mt-1 truncate text-sm text-ink-2">{row.customerName}</p>
                      {row.tags.length > 0 && (
                        <div className="mt-1">
                          <TagChips tags={row.tags} />
                        </div>
                      )}
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
                        <span>{t(`priority.${row.priority}`)}</span>
                        <span aria-hidden="true">·</span>
                        <span><Isolate dir="auto">{formatDate(row.lastActivityAt, locale)}</Isolate></span>
                      </p>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </CardBody>
      </Card>

      {can('tickets.create') && (
        <Card>
          <CardHeader title={t('create.title')} description={t('create.body')} />
          <CardBody>
            <form
              className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (form.subject.trim() && form.description.trim() && form.customerId) create.mutate();
              }}
            >
              <label>
                <span className="mb-1 block text-xs font-medium text-ink-2">{t('create.customer')}</span>
                <select
                  required
                  className={selectClass}
                  value={form.customerId}
                  onChange={(event) => setForm({ ...form, customerId: event.target.value })}
                >
                  <option value="">{t('create.pickCustomer')}</option>
                  {(customers.data?.items ?? []).map((customer) => (
                    <option key={customer.id} value={customer.id}>
                      {customer.fullName}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="mb-1 block text-xs font-medium text-ink-2">{t('create.department')}</span>
                <select
                  className={selectClass}
                  value={form.departmentId}
                  onChange={(event) => setForm({ ...form, departmentId: event.target.value })}
                >
                  <option value="">{t('create.noDepartment')}</option>
                  {(departments.data ?? []).map((department) => (
                    <option key={department.id} value={department.id}>
                      {department.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="mb-1 block text-xs font-medium text-ink-2">{t('create.priority')}</span>
                <select
                  className={selectClass}
                  value={form.priority}
                  onChange={(event) => setForm({ ...form, priority: event.target.value as typeof form.priority })}
                >
                  <option value="low">{t('priority.low')}</option>
                  <option value="normal">{t('priority.normal')}</option>
                  <option value="high">{t('priority.high')}</option>
                  <option value="urgent">{t('priority.urgent')}</option>
                </select>
              </label>
              <label>
                <span className="mb-1 block text-xs font-medium text-ink-2">{t('create.subject')}</span>
                <input
                  required
                  className={inputClass}
                  value={form.subject}
                  onChange={(event) => setForm({ ...form, subject: event.target.value })}
                />
              </label>
              <label className="sm:col-span-2 lg:col-span-3">
                <span className="mb-1 block text-xs font-medium text-ink-2">{t('create.description')}</span>
                <input
                  required
                  className={inputClass}
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                />
              </label>
              <div className="flex items-end">
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  className="gap-1.5"
                  disabled={create.isPending || !form.subject.trim() || !form.description.trim() || !form.customerId}
                >
                  <TicketIcon className="size-4" />
                  {t('create.submit')}
                </Button>
              </div>
            </form>
          </CardBody>
        </Card>
      )}
    </div>
  );
}
