import { Fragment, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Download, UserPlus, UsersRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { apiGet, apiRequest, downloadFile, ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useUiStore } from '@/stores/ui.store';
import { useSession } from '@/features/auth/session';
import { CustomerNotes } from './customer-notes';
import { CustomerPortal } from './customer-portal';
import { Isolate } from '@/components/ui/isolate';

interface CustomerRow {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  companyName: string | null;
  type: string;
  status: string;
  createdAt: string;
  noteCount: number;
}

interface CustomerList {
  items: CustomerRow[];
  total: number;
}

const inputClass =
  'h-8 w-full rounded-md border border-strong bg-surface-2 px-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-primary-400 focus:bg-surface focus:outline-none';
const selectClass =
  'h-8 rounded-md border border-strong bg-surface-2 px-2 text-sm text-ink focus:border-primary-400 focus:outline-none';

const emptyForm = { fullName: '', email: '', phone: '', companyName: '', type: 'individual' as 'individual' | 'company' };

export function CustomersPage(): React.ReactElement {
  const { t } = useTranslation('customers');
  const locale = useUiStore((state) => state.locale);
  const { can } = useSession();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [openId, setOpenId] = useState<string | null>(null);
  const [portalId, setPortalId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (status) params.set('status', status);
    return params.toString();
  }, [search, status]);

  const customers = useQuery({
    queryKey: ['customers', query],
    queryFn: () => apiGet<CustomerList>(`/customers${query ? `?${query}` : ''}`)
  });

  const describe = (caught: unknown): string => {
    if (caught instanceof ApiError) {
      if (caught.code === 'CUSTOMER_EXISTS') return t('errors.exists');
      return caught.message;
    }
    return t('errors.unexpected');
  };

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['customers'] });
  };

  const create = useMutation({
    mutationFn: () =>
      apiRequest<CustomerRow>('/customers', {
        method: 'POST',
        body: {
          fullName: form.fullName,
          email: form.email || null,
          phone: form.phone || null,
          companyName: form.companyName || null,
          type: form.type
        }
      }),
    onSuccess: (row) => {
      setError(null);
      setNotice(t('notices.created', { name: row.fullName }));
      setForm(emptyForm);
      refresh();
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const deactivate = useMutation({
    mutationFn: (id: string) => apiRequest(`/customers/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setError(null);
      setNotice(t('notices.deactivated'));
      refresh();
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const rows = customers.data?.items ?? [];
  const statusTone = (value: string): 'success' | 'danger' | 'neutral' =>
    value === 'active' ? 'success' : value === 'blocked' ? 'danger' : 'neutral';

  const notesToggle = (row: CustomerRow): React.ReactNode =>
    can('customers.note.view') ? (
      <Button variant="ghost" size="sm" className="gap-1" onClick={() => setOpenId(openId === row.id ? null : row.id)}>
        {openId === row.id ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
        {t('actions.notes')}
      </Button>
    ) : null;

  const portalToggle = (row: CustomerRow): React.ReactNode =>
    can('customers.view') ? (
      <Button variant="ghost" size="sm" onClick={() => setPortalId(portalId === row.id ? null : row.id)}>
        {t('actions.portal')}
      </Button>
    ) : null;

  const deactivateButton = (row: CustomerRow): React.ReactNode =>
    can('customers.deactivate') ? (
      <Button variant="secondary" size="sm" disabled={deactivate.isPending} onClick={() => deactivate.mutate(row.id)}>
        {t('actions.deactivate')}
      </Button>
    ) : null;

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
        <CardHeader title={t('list.title')} description={t('list.count', { count: customers.data?.total ?? 0 })} />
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
                <option value="active">{t('status.active')}</option>
                <option value="inactive">{t('status.inactive')}</option>
                <option value="blocked">{t('status.blocked')}</option>
              </select>
            </label>
            {can('customers.export') && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="ms-auto gap-1.5"
                onClick={() => void downloadFile(`/customers/export.csv${query ? `?${query}` : ''}`)}
              >
                <Download className="size-4" aria-hidden="true" />
                {t('export.csv')}
              </Button>
            )}
          </div>

          {customers.isLoading ? (
            <p className="text-sm text-ink-muted">{t('loading')}</p>
          ) : rows.length === 0 ? (
            <EmptyState
              icon={<UsersRound className="size-5" aria-hidden="true" />}
              title={t('empty.title')}
              body={search || status ? t('empty.filtered') : t('empty.body')}
            />
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[760px] text-start text-sm">
                  <thead className="bg-surface-2 text-xs uppercase tracking-wide text-ink-muted">
                    <tr>
                      <th className="px-4 py-2 text-start font-medium">{t('columns.name')}</th>
                      <th className="px-4 py-2 text-start font-medium">{t('columns.company')}</th>
                      <th className="px-4 py-2 text-start font-medium">{t('columns.phone')}</th>
                      <th className="px-4 py-2 text-start font-medium">{t('columns.notes')}</th>
                      <th className="px-4 py-2 text-start font-medium">{t('columns.status')}</th>
                      <th className="px-4 py-2 text-start font-medium">{t('columns.created')}</th>
                      <th className="px-4 py-2 text-start font-medium">{t('columns.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-subtle">
                    {rows.map((row) => (
                      <Fragment key={row.id}>
                        <tr>
                          <td className="px-4 py-2.5">
                            <p className="font-medium text-ink">{row.fullName}</p>
                            <p className="text-xs text-ink-muted">{row.email ?? '—'}</p>
                          </td>
                          <td className="px-4 py-2.5 text-ink-2">{row.companyName ?? '—'}</td>
                          <td className="px-4 py-2.5 text-ink-muted">
                            <Isolate>{row.phone ?? '—'}</Isolate>
                          </td>
                          <td className="px-4 py-2.5 text-ink-muted">{row.noteCount}</td>
                          <td className="px-4 py-2.5">
                            <Badge tone={statusTone(row.status)}>{t(`status.${row.status}`)}</Badge>
                          </td>
                          <td className="px-4 py-2.5 text-ink-muted"><Isolate dir="auto">{formatDate(row.createdAt, locale)}</Isolate></td>
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {notesToggle(row)}
                              {portalToggle(row)}
                              {deactivateButton(row)}
                            </div>
                          </td>
                        </tr>
                        {openId === row.id && (
                          <tr className="bg-surface-2/60">
                            <td colSpan={7} className="px-4 py-3">
                              <CustomerNotes customerId={row.id} />
                            </td>
                          </tr>
                        )}
                        {portalId === row.id && (
                          <tr className="bg-surface-2/60">
                            <td colSpan={7} className="px-4 py-3">
                              <CustomerPortal customerId={row.id} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul className="divide-y divide-subtle md:hidden">
                {rows.map((row) => (
                  <li key={row.id} className="min-w-0 py-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <p className="min-w-0 truncate font-medium text-ink">{row.fullName}</p>
                      <Badge tone={statusTone(row.status)}>{t(`status.${row.status}`)}</Badge>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-ink-muted">{row.email ?? '—'}</p>
                    <p className="mt-1 truncate text-sm text-ink-2">{row.companyName ?? '—'}</p>
                    <p className="truncate text-xs text-ink-muted">
                      <Isolate>{row.phone ?? '—'}</Isolate>
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {notesToggle(row)}
                      {portalToggle(row)}
                      {deactivateButton(row)}
                      <Badge tone="neutral">
                        {t('columns.notes')} {row.noteCount}
                      </Badge>
                    </div>
                    {portalId === row.id && (
                      <div className="mt-2 rounded-md bg-surface-2 px-3 py-2">
                        <CustomerPortal customerId={row.id} />
                      </div>
                    )}
                    {openId === row.id && (
                      <div className="mt-2 rounded-md bg-surface-2 px-3 py-2">
                        <CustomerNotes customerId={row.id} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </CardBody>
      </Card>

      {can('customers.create') && (
        <Card>
          <CardHeader title={t('create.title')} description={t('create.body')} />
          <CardBody>
            <form
              className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5"
              onSubmit={(event) => {
                event.preventDefault();
                if (form.fullName.trim()) create.mutate();
              }}
            >
              <label>
                <span className="mb-1 block text-xs font-medium text-ink-2">{t('create.fullName')}</span>
                <input
                  required
                  className={inputClass}
                  value={form.fullName}
                  onChange={(event) => setForm({ ...form, fullName: event.target.value })}
                />
              </label>
              <label>
                <span className="mb-1 block text-xs font-medium text-ink-2">{t('create.email')}</span>
                <input
                  type="email"
                  className={inputClass}
                  value={form.email}
                  onChange={(event) => setForm({ ...form, email: event.target.value })}
                />
              </label>
              <label>
                <span className="mb-1 block text-xs font-medium text-ink-2">{t('create.phone')}</span>
                <input
                  className={inputClass}
                  dir="ltr"
                  value={form.phone}
                  onChange={(event) => setForm({ ...form, phone: event.target.value })}
                />
              </label>
              <label>
                <span className="mb-1 block text-xs font-medium text-ink-2">{t('create.company')}</span>
                <input
                  className={inputClass}
                  value={form.companyName}
                  onChange={(event) => setForm({ ...form, companyName: event.target.value })}
                />
              </label>
              <div className="flex items-end gap-2">
                <label className="flex-1">
                  <span className="mb-1 block text-xs font-medium text-ink-2">{t('create.type')}</span>
                  <select
                    className={selectClass}
                    value={form.type}
                    onChange={(event) => setForm({ ...form, type: event.target.value as 'individual' | 'company' })}
                  >
                    <option value="individual">{t('type.individual')}</option>
                    <option value="company">{t('type.company')}</option>
                  </select>
                </label>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  className="gap-1.5"
                  disabled={create.isPending || !form.fullName.trim()}
                >
                  <UserPlus className="size-4" />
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
