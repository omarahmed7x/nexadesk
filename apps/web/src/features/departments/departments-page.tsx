import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { apiGet, apiRequest, ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useUiStore } from '@/stores/ui.store';
import { useSession } from '@/features/auth/session';

interface DepartmentRow {
  id: string;
  name: string;
  description: string | null;
  status: string;
  managerMembershipId: string | null;
  createdAt: string;
}

const inputClass =
  'h-8 w-full rounded-md border border-strong bg-surface-2 px-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-primary-400 focus:bg-surface focus:outline-none';

export function DepartmentsPage(): React.ReactElement {
  const { t } = useTranslation('departments');
  const locale = useUiStore((state) => state.locale);
  const { can } = useSession();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const departments = useQuery({ queryKey: ['departments'], queryFn: () => apiGet<DepartmentRow[]>('/departments') });

  const describe = (caught: unknown): string => {
    if (caught instanceof ApiError) {
      if (caught.code === 'DEPARTMENT_EXISTS') return t('errors.exists');
      return caught.message;
    }
    return t('errors.unexpected');
  };

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['departments'] });
  };

  const create = useMutation({
    mutationFn: () =>
      apiRequest<DepartmentRow>('/departments', {
        method: 'POST',
        body: { name, description: description.trim() || undefined }
      }),
    onSuccess: (row) => {
      setError(null);
      setNotice(t('notices.created', { name: row.name }));
      setName('');
      setDescription('');
      invalidate();
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const archive = useMutation({
    mutationFn: (id: string) => apiRequest(`/departments/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setError(null);
      setNotice(t('notices.archived'));
      invalidate();
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const rows = departments.data ?? [];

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
        <CardHeader title={t('list.title')} description={t('list.count', { count: rows.length })} />
        {departments.isLoading ? (
          <CardBody>
            <p className="text-sm text-ink-muted">{t('loading')}</p>
          </CardBody>
        ) : rows.length === 0 ? (
          <EmptyState icon={<Building2 className="size-5" aria-hidden="true" />} title={t('empty.title')} body={t('empty.body')} />
        ) : (
          <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[640px] text-start text-sm">
              <thead className="bg-surface-2 text-xs uppercase tracking-wide text-ink-muted">
                <tr>
                  <th className="px-4 py-2 text-start font-medium">{t('columns.name')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('columns.description')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('columns.created')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('columns.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="px-4 py-2.5">
                      <p className="font-medium text-ink">{row.name}</p>
                      <Badge tone={row.status === 'active' ? 'success' : 'neutral'}>{t(`status.${row.status}`)}</Badge>
                    </td>
                    <td className="px-4 py-2.5 text-ink-2">{row.description ?? '—'}</td>
                    <td className="px-4 py-2.5 text-ink-muted"><Isolate dir="auto">{formatDate(row.createdAt, locale)}</Isolate></td>
                    <td className="px-4 py-2.5">
                      {can('departments.delete') && (
                        <Button variant="secondary" size="sm" disabled={archive.isPending} onClick={() => archive.mutate(row.id)}>
                          {t('actions.archive')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="divide-y divide-subtle md:hidden">
            {rows.map((row) => (
              <li key={row.id} className="min-w-0 py-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <p className="min-w-0 truncate font-medium text-ink">{row.name}</p>
                  <Badge tone={row.status === 'active' ? 'success' : 'neutral'}>{t(`status.${row.status}`)}</Badge>
                </div>
                <p className="mt-0.5 break-words text-sm text-ink-2">{row.description ?? '—'}</p>
                <p className="mt-1 text-xs text-ink-muted"><Isolate dir="auto">{formatDate(row.createdAt, locale)}</Isolate></p>
                {can('departments.delete') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="mt-2"
                    disabled={archive.isPending}
                    onClick={() => archive.mutate(row.id)}
                  >
                    {t('actions.archive')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          </>
        )}
      </Card>

      {can('departments.create') && (
        <Card>
          <CardHeader title={t('create.title')} description={t('create.body')} />
          <CardBody>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (name.trim()) create.mutate();
              }}
            >
              <label className="min-w-[200px] flex-1">
                <span className="mb-1 block text-xs font-medium text-ink-2">{t('create.name')}</span>
                <input required className={inputClass} value={name} onChange={(event) => setName(event.target.value)} />
              </label>
              <label className="min-w-[240px] flex-[2]">
                <span className="mb-1 block text-xs font-medium text-ink-2">{t('create.description')}</span>
                <input className={inputClass} value={description} onChange={(event) => setDescription(event.target.value)} />
              </label>
              <Button type="submit" variant="primary" size="sm" className="gap-1.5" disabled={create.isPending || !name.trim()}>
                <Plus className="size-4" />
                {t('create.submit')}
              </Button>
            </form>
          </CardBody>
        </Card>
      )}
    </div>
  );
}
