import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { apiGet, apiRequest, ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useUiStore } from '@/stores/ui.store';
import { useSession } from '@/features/auth/session';

interface CustomerNoteRow {
  id: string;
  body: string;
  isPinned: boolean;
  authorName: string | null;
  createdAt: string;
}

const inputClass =
  'h-8 w-full rounded-md border border-strong bg-surface-2 px-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-primary-400 focus:bg-surface focus:outline-none';

/** Notes are internal: they never leave the organization and never reach the customer portal. */
export function CustomerNotes({ customerId }: { customerId: string }): React.ReactElement {
  const { t } = useTranslation('customers');
  const locale = useUiStore((state) => state.locale);
  const { can } = useSession();
  const queryClient = useQueryClient();
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);

  const notes = useQuery({
    queryKey: ['customer-notes', customerId],
    queryFn: () => apiGet<CustomerNoteRow[]>(`/customers/${customerId}/notes`)
  });

  const add = useMutation({
    mutationFn: () => apiRequest(`/customers/${customerId}/notes`, { method: 'POST', body: { body } }),
    onSuccess: () => {
      setError(null);
      setBody('');
      void queryClient.invalidateQueries({ queryKey: ['customer-notes', customerId] });
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
    },
    onError: (caught) => setError(caught instanceof ApiError ? caught.message : t('errors.unexpected'))
  });

  return (
    <div>
      <h3 className="text-sm font-medium text-ink">{t('notes.title')}</h3>
      {notes.isLoading ? (
        <p className="mt-1 text-sm text-ink-muted">{t('loading')}</p>
      ) : !notes.data || notes.data.length === 0 ? (
        <p className="mt-1 text-sm text-ink-muted">{t('notes.empty')}</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {notes.data.map((note) => (
            <li key={note.id} className="rounded-md bg-surface px-3 py-2 text-sm">
              <p className="text-ink">{note.body}</p>
              <p className="mt-0.5 text-xs text-ink-muted">
                {note.authorName ?? '—'} · <Isolate dir="auto">{formatDate(note.createdAt, locale)}</Isolate>
              </p>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
      {can('customers.note.create') && (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (body.trim()) add.mutate();
          }}
        >
          <label className="min-w-[220px] flex-1">
            <span className="mb-1 block text-xs font-medium text-ink-2">{t('notes.add')}</span>
            <input
              className={inputClass}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              placeholder={t('notes.placeholder')}
            />
          </label>
          <Button type="submit" size="sm" variant="primary" disabled={add.isPending || !body.trim()}>
            {t('notes.submit')}
          </Button>
        </form>
      )}
    </div>
  );
}
