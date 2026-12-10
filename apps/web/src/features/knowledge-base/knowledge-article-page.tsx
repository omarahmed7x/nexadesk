import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { apiGet, apiRequest, ApiError } from '@/lib/api';

interface TranslationRow {
  id: string;
  locale: string;
  title: string;
  slug: string;
  summary: string | null;
  content: string;
  status: 'draft' | 'published';
  publishedAt: string | null;
}

interface ArticleRow {
  id: string;
  slug: string;
  categoryId: string | null;
  status: 'draft' | 'published' | 'archived';
  defaultLocale: string;
  publishedAt: string | null;
  translations: TranslationRow[];
}

interface CategoryRow {
  id: string;
  name: string;
}

const inputClass =
  'h-8 w-full rounded-md border border-strong bg-surface-2 px-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-primary-400 focus:bg-surface focus:outline-none';
const areaClass =
  'w-full rounded-md border border-strong bg-surface-2 px-2.5 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-primary-400 focus:bg-surface focus:outline-none';

const LOCALES = ['ar', 'en'] as const;

export function KnowledgeArticlePage(): React.ReactElement {
  const { t } = useTranslation('knowledgeBase');
  const { id = '' } = useParams();
  const queryClient = useQueryClient();

  const article = useQuery({ queryKey: ['kb', 'article', id], queryFn: () => apiGet<ArticleRow>(`/knowledge/articles/${id}`) });
  const categories = useQuery({ queryKey: ['kb', 'categories'], queryFn: () => apiGet<CategoryRow[]>('/knowledge/categories') });

  const [tab, setTab] = useState<(typeof LOCALES)[number]>('ar');
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [content, setContent] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const current = article.data?.translations.find((translation) => translation.locale === tab) ?? null;

  useEffect(() => {
    setTitle(current?.title ?? '');
    setSummary(current?.summary ?? '');
    setContent(current?.content ?? '');
  }, [current?.id, current?.title, current?.summary, current?.content]);

  useEffect(() => {
    setCategoryId(article.data?.categoryId ?? '');
  }, [article.data?.categoryId]);

  const describe = (caught: unknown): string => {
    if (caught instanceof ApiError) {
      if (caught.code === 'KB_TRANSLATION_EXISTS') return t('errors.slugTaken');
      if (caught.code === 'KB_ARTICLE_NOT_FOUND') return t('errors.notFound');
      return caught.message;
    }
    return t('errors.unexpected');
  };

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['kb'] });
  };

  const save = useMutation({
    mutationFn: () =>
      apiRequest<ArticleRow>(`/knowledge/articles/${id}/translations`, {
        method: 'PATCH',
        body: { locale: tab, title, summary: summary.trim() === '' ? null : summary, content }
      }),
    onSuccess: () => {
      setError(null);
      setNotice(t('editor.saved'));
      refresh();
    },
    onError: (caught) => setError(describe(caught))
  });

  const publish = useMutation({
    mutationFn: () => apiRequest<ArticleRow>(`/knowledge/articles/${id}/publish`, { method: 'POST', body: { locale: tab } }),
    onSuccess: () => {
      setError(null);
      setNotice(t('editor.published'));
      refresh();
    },
    onError: (caught) => setError(describe(caught))
  });

  const moveCategory = useMutation({
    mutationFn: () =>
      apiRequest<ArticleRow>(`/knowledge/articles/${id}`, {
        method: 'PATCH',
        body: { categoryId: categoryId === '' ? null : categoryId }
      }),
    onSuccess: () => {
      setError(null);
      setNotice(t('editor.categorySaved'));
      refresh();
    },
    onError: (caught) => setError(describe(caught))
  });

  if (article.isError) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-danger">{t('errors.notFound')}</p>
        <Link to="/knowledge-base" className="text-sm text-primary-600 hover:underline">
          {t('editor.back')}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Link to="/knowledge-base" className="inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
        {t('editor.back')}
      </Link>

      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold text-ink">{current?.title || article.data?.slug || '…'}</h1>
        <Badge tone={article.data?.status === 'published' ? 'success' : 'neutral'}>
          {t(`status.${article.data?.status ?? 'draft'}`)}
        </Badge>
      </div>

      {notice && <p className="rounded-md bg-success-soft px-3 py-2 text-sm text-success">{notice}</p>}
      {error && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <Card>
        <CardHeader title={t('editor.categoryTitle')} description={t('editor.categoryDescription')} />
        <CardBody>
          <div className="flex flex-wrap items-end gap-2">
            <label className="block flex-1 text-sm">
              <span className="mb-1 block text-xs text-ink-muted">{t('list.category')}</span>
              <select className={inputClass} value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
                <option value="">{t('list.noCategory')}</option>
                {(categories.data ?? []).map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            </label>
            <Button onClick={() => moveCategory.mutate()} disabled={moveCategory.isPending}>
              {t('editor.saveCategory')}
            </Button>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('editor.languagesTitle')} description={t('editor.languagesDescription')} />
        <CardBody>
          <div className="flex flex-wrap items-center gap-2">
            {LOCALES.map((code) => {
              const translation = article.data?.translations.find((row) => row.locale === code) ?? null;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => setTab(code)}
                  className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm ${
                    tab === code ? 'border-primary-400 bg-surface-2 text-ink' : 'border-strong text-ink-2 hover:bg-surface-2'
                  }`}
                >
                  {t(`locales.${code}`)}
                  <Badge tone={translation?.status === 'published' ? 'success' : 'neutral'}>
                    {translation === null ? t('editor.notWritten') : t(`status.${translation.status}`)}
                  </Badge>
                </button>
              );
            })}
          </div>

          <div className="mt-3 space-y-3">
            <label className="block text-sm">
              <span className="mb-1 block text-xs text-ink-muted">{t('editor.title')}</span>
              <input className={inputClass} value={title} onChange={(event) => setTitle(event.target.value)} />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-xs text-ink-muted">{t('editor.summary')}</span>
              <input className={inputClass} value={summary} onChange={(event) => setSummary(event.target.value)} />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-xs text-ink-muted">{t('editor.content')}</span>
              <textarea
                className={`${areaClass} min-h-40`}
                value={content}
                onChange={(event) => setContent(event.target.value)}
              />
            </label>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button onClick={() => save.mutate()} disabled={save.isPending || title.trim().length < 3 || content.trim() === ''}>
                {t('editor.save')}
              </Button>
              <Button
                variant="primary"
                onClick={() => publish.mutate()}
                disabled={publish.isPending || current === null || current.status === 'published'}
              >
                <Send className="size-4" aria-hidden="true" />
                {t('editor.publish')}
              </Button>
            </div>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
