import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, ThumbsDown, ThumbsUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { apiGet, apiRequest } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useUiStore } from '@/stores/ui.store';

interface PortalArticleRow {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  categoryId: string | null;
  categoryName: string | null;
  updatedAt: string;
}

interface PortalArticleDetail extends PortalArticleRow {
  content: string;
  locale: string;
}

export function PortalHelpPage(): React.ReactElement {
  const { t } = useTranslation('portal');
  const locale = useUiStore((state) => state.locale);
  const articles = useQuery({
    queryKey: ['portal', 'help', locale],
    queryFn: () => apiGet<PortalArticleRow[]>(`/portal/knowledge?locale=${locale}`)
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">{t('help.title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('help.subtitle')}</p>
      </div>

      <Card>
        <CardHeader title={t('help.tableTitle')} description={t('help.tableDescription')} />
        <CardBody>
          {articles.isLoading ? (
            <p className="text-sm text-ink-muted">…</p>
          ) : (articles.data ?? []).length === 0 ? (
            <EmptyState title={t('help.empty')} body={t('help.emptyHint')} />
          ) : (
            <ul className="divide-y divide-subtle">
              {(articles.data ?? []).map((article) => (
                <li key={article.id} className="py-3 first:pt-0 last:pb-0">
                  <Link to={`/portal/help/${article.slug}`} className="text-sm font-medium text-primary-600 hover:underline">
                    {article.title}
                  </Link>
                  {article.summary && <p className="mt-1 text-sm text-ink-2">{article.summary}</p>}
                  <p className="mt-1 text-xs text-ink-muted">
                    {article.categoryName ?? t('help.noCategory')} · {formatDate(article.updatedAt, locale)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

export function PortalHelpArticlePage(): React.ReactElement {
  const { t } = useTranslation('portal');
  const { slug = '' } = useParams();
  const locale = useUiStore((state) => state.locale);
  const [sent, setSent] = useState<boolean | null>(null);

  const article = useQuery({
    queryKey: ['portal', 'help', slug, locale],
    queryFn: () => apiGet<PortalArticleDetail>(`/portal/knowledge/${slug}?locale=${locale}`)
  });

  const feedback = useMutation({
    mutationFn: (isHelpful: boolean) =>
      apiRequest<{ id: string }>(`/portal/knowledge/${slug}/feedback?locale=${locale}`, {
        method: 'POST',
        body: { isHelpful }
      }),
    onSuccess: (_row, isHelpful) => setSent(isHelpful)
  });

  if (article.isError) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-danger">{t('help.notFound')}</p>
        <Link to="/portal/help" className="text-sm text-primary-600 hover:underline">
          {t('help.back')}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Link to="/portal/help" className="inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
        {t('help.back')}
      </Link>

      <Card>
        <CardHeader title={article.data?.title ?? '…'} description={article.data?.categoryName ?? undefined} />
        <CardBody>
          <div className="whitespace-pre-line text-sm text-ink">{article.data?.content ?? ''}</div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('help.feedbackTitle')} description={t('help.feedbackDescription')} />
        <CardBody>
          {sent === null ? (
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={() => feedback.mutate(true)} disabled={feedback.isPending}>
                <ThumbsUp className="size-4" aria-hidden="true" />
                {t('help.helpful')}
              </Button>
              <Button variant="secondary" onClick={() => feedback.mutate(false)} disabled={feedback.isPending}>
                <ThumbsDown className="size-4" aria-hidden="true" />
                {t('help.notHelpful')}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-success">{sent ? t('help.thanksHelpful') : t('help.thanksNotHelpful')}</p>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
