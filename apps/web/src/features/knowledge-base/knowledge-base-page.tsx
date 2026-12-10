import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { apiGet, apiRequest, ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useUiStore } from '@/stores/ui.store';
import { useSession } from '@/features/auth/session';

interface TranslationRow {
  id: string;
  locale: string;
  title: string;
  slug: string;
  summary: string | null;
  content: string;
  status: 'draft' | 'published';
}

interface ArticleRow {
  id: string;
  slug: string;
  categoryId: string | null;
  status: 'draft' | 'published' | 'archived';
  defaultLocale: string;
  publishedAt: string | null;
  viewCount: number;
  updatedAt: string;
  translations: TranslationRow[];
}

interface CategoryRow {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  description: string | null;
}

const inputClass =
  'h-8 w-full rounded-md border border-strong bg-surface-2 px-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-primary-400 focus:bg-surface focus:outline-none';

export function KnowledgeBasePage(): React.ReactElement {
  const { t } = useTranslation('knowledgeBase');
  const locale = useUiStore((state) => state.locale);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const [search, setSearch] = useState('');
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);

  const articles = useQuery({ queryKey: ['kb', 'articles'], queryFn: () => apiGet<ArticleRow[]>('/knowledge/articles') });
  const categories = useQuery({ queryKey: ['kb', 'categories'], queryFn: () => apiGet<CategoryRow[]>('/knowledge/categories') });

  const create = useMutation({
    mutationFn: () =>
      apiRequest<ArticleRow>('/knowledge/articles', {
        method: 'POST',
        body: { title, content: t('list.newArticleBody'), locale }
      }),
    onSuccess: (row) => {
      setError(null);
      setTitle('');
      void queryClient.invalidateQueries({ queryKey: ['kb'] });
      navigate(`/knowledge-base/${row.id}`);
    },
    onError: (caught) => setError(caught instanceof ApiError ? caught.message : t('errors.unexpected'))
  });

  const visible = (articles.data ?? []).filter((row) => {
    if (search.trim() === '') return true;
    const needle = search.trim().toLowerCase();
    return row.translations.some((translation) => translation.title.toLowerCase().includes(needle));
  });

  const categoryName = (id: string | null): string =>
    id === null ? t('list.noCategory') : (categories.data ?? []).find((row) => row.id === id)?.name ?? t('list.noCategory');

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">{t('list.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('list.subtitle')}</p>
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {(categories.data ?? []).map((category) => (
          <Card key={category.id}>
            <CardBody>
              <div className="flex items-center gap-2">
                <BookOpen className="size-4 text-ink-muted" aria-hidden="true" />
                <span className="text-sm font-medium text-ink">{category.name}</span>
              </div>
              <p className="mt-1 text-xs text-ink-muted">
                {(articles.data ?? []).filter((row) => row.categoryId === category.id).length} {t('list.articlesCount')}
              </p>
            </CardBody>
          </Card>
        ))}
        {can('knowledge.create') && (
          <Card>
            <CardBody>
              <label className="block text-xs text-ink-muted" htmlFor="kb-new-title">
                {t('list.newArticle')}
              </label>
              <div className="mt-1 flex items-center gap-2">
                <input
                  id="kb-new-title"
                  className={inputClass}
                  value={title}
                  placeholder={t('list.newArticlePlaceholder')}
                  onChange={(event) => setTitle(event.target.value)}
                />
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => create.mutate()}
                  disabled={create.isPending || title.trim().length < 3}
                >
                  <Plus className="size-4" aria-hidden="true" />
                  {t('list.create')}
                </Button>
              </div>
            </CardBody>
          </Card>
        )}
      </div>

      <Card>
        <CardHeader title={t('list.tableTitle')} description={t('list.tableDescription')} />
        <CardBody>
          <div className="mb-3 flex items-center gap-2">
            <Search className="size-4 text-ink-muted" aria-hidden="true" />
            <input
              className={inputClass}
              value={search}
              placeholder={t('list.searchPlaceholder')}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          {articles.isLoading ? (
            <p className="text-sm text-ink-muted">…</p>
          ) : visible.length === 0 ? (
            <EmptyState title={t('list.empty')} body={t('list.emptyHint')} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-ink-muted">
                    <th className="py-2 text-start font-medium">{t('list.article')}</th>
                    <th className="py-2 text-start font-medium">{t('list.category')}</th>
                    <th className="py-2 text-start font-medium">{t('list.languages')}</th>
                    <th className="py-2 text-start font-medium">{t('list.updated')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-subtle">
                  {visible.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2">
                        <Link to={`/knowledge-base/${row.id}`} className="text-primary-600 hover:underline">
                          {row.translations.find((translation) => translation.locale === locale)?.title ??
                            row.translations[0]?.title ??
                            row.slug}
                        </Link>
                      </td>
                      <td className="py-2 text-ink-2">{categoryName(row.categoryId)}</td>
                      <td className="py-2">
                        <span className="flex flex-wrap items-center gap-1">
                          {row.translations.map((translation) => (
                            <Badge key={translation.id} tone={translation.status === 'published' ? 'success' : 'neutral'}>
                              {t(`locales.${translation.locale}`, translation.locale)} · {t(`status.${translation.status}`)}
                            </Badge>
                          ))}
                        </span>
                      </td>
                      <td className="py-2 text-ink-2">
                        <Isolate dir="auto">{formatDateTime(row.updatedAt, locale)}</Isolate>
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
