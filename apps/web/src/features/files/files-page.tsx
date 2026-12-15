import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderOpen, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { apiGet, apiRequest, ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useUiStore } from '@/stores/ui.store';
import { useSession } from '@/features/auth/session';

interface StoredFileRow {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  entityType: string | null;
  entityId: string | null;
  createdAt: string;
}

/** Human-readable size: 1.2 MB, 840 B. */
function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The organization file library (FIL-01). Uploads go through the same allow-list and random
 * storage key as ticket attachments, and a file a ticket is using cannot be deleted here: the API
 * refuses it with FILE_IN_USE and the screen says why.
 */
export function FilesPage(): React.ReactElement {
  const { t } = useTranslation(['files', 'common']);
  const locale = useUiStore((state) => state.locale);
  const { can } = useSession();
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const files = useQuery({ queryKey: ['files'], queryFn: () => apiGet<StoredFileRow[]>('/files') });

  const describe = (caught: unknown): string => {
    if (caught instanceof ApiError) {
      if (caught.code === 'FILE_TYPE_NOT_ALLOWED') return t('errors.type');
      if (caught.code === 'FILE_IN_USE') return t('errors.inUse');
      return caught.message;
    }
    return t('errors.unexpected');
  };

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const body = new FormData();
      body.append('file', file);
      const response = await fetch('/api/v1/files', { method: 'POST', body, credentials: 'include' });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: { message?: string; code?: string } };
        throw new ApiError(payload?.error?.message ?? t('errors.unexpected'), response.status, payload?.error?.code);
      }
      return (await response.json()) as StoredFileRow;
    },
    onSuccess: (row) => {
      setError(null);
      setNotice(t('notices.uploaded', { name: row.originalName }));
      void queryClient.invalidateQueries({ queryKey: ['files'] });
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const remove = useMutation({
    mutationFn: (id: string) => apiRequest<void>(`/files/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setError(null);
      setNotice(t('notices.deleted'));
      void queryClient.invalidateQueries({ queryKey: ['files'] });
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const rows = files.data ?? [];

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
        <CardBody className="space-y-3">
          {can('files.upload') && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={input}
                type="file"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) upload.mutate(file);
                  event.target.value = '';
                }}
              />
              <Button variant="primary" size="sm" className="gap-1.5" disabled={upload.isPending} onClick={() => input.current?.click()}>
                <Upload className="size-4" aria-hidden="true" />
                {upload.isPending ? t('uploading') : t('upload')}
              </Button>
              <p className="text-xs text-ink-muted">{t('limits')}</p>
            </div>
          )}

          {files.isLoading ? (
            <p className="text-sm text-ink-muted">{t('loading')}</p>
          ) : rows.length === 0 ? (
            <EmptyState
              icon={<FolderOpen className="size-5" aria-hidden="true" />}
              title={t('empty.title')}
              body={t('empty.body')}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-start text-sm">
                <thead className="bg-surface-2 text-xs uppercase tracking-wide text-ink-muted">
                  <tr>
                    <th className="px-4 py-2 text-start font-medium">{t('columns.name')}</th>
                    <th className="px-4 py-2 text-start font-medium">{t('columns.size')}</th>
                    <th className="px-4 py-2 text-start font-medium">{t('columns.linked')}</th>
                    <th className="px-4 py-2 text-start font-medium">{t('columns.created')}</th>
                    <th className="px-4 py-2 text-start font-medium">{t('columns.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-subtle">
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-ink">
                          <Isolate dir="auto">{row.originalName}</Isolate>
                        </p>
                        <p className="text-xs text-ink-muted" dir="ltr">
                          <Isolate>{row.mimeType}</Isolate>
                        </p>
                      </td>
                      <td className="px-4 py-2.5 text-ink-muted">
                        <Isolate dir="ltr">{size(row.sizeBytes)}</Isolate>
                      </td>
                      <td className="px-4 py-2.5 text-ink-muted">
                        {row.entityType ? t(`linked.${row.entityType}`, row.entityType) : t('linked.none')}
                      </td>
                      <td className="px-4 py-2.5 text-ink-muted">
                        <Isolate dir="auto">{formatDate(row.createdAt, locale)}</Isolate>
                      </td>
                      <td className="px-4 py-2.5">
                        {can('files.delete') && (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={t('deleteOne', { name: row.originalName })}
                            disabled={remove.isPending}
                            onClick={() => remove.mutate(row.id)}
                          >
                            <Trash2 className="size-4" aria-hidden="true" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
