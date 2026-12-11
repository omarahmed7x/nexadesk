import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Isolate } from '@/components/ui/isolate';
import { ApiError, apiGet, apiRequest } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useUiStore } from '@/stores/ui.store';

interface PlanRow {
  key: string;
  name: string;
  description: string;
  monthlyPrice: string;
  annualPrice: string;
  currency: string;
  maxUsers: number;
  maxCustomers: number;
  maxTicketsPerMonth: number;
  storageLimitMb: number;
  features: Array<{ key: string; enabled: boolean; limit: number | null }>;
}

interface SubscriptionRow {
  id: string;
  status: string;
  billingCycle: string;
  plan: { key: string; name: string; monthlyPrice: string; annualPrice: string; currency: string };
  startedAt: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  canceledAt: string | null;
  seats: number;
  limits: { maxUsers: number; maxCustomers: number; maxTicketsPerMonth: number; storageLimitMb: number };
  usage: { users: number; customers: number; ticketsThisMonth: number; storageMb: number };
  usageState: {
    users: UsageState;
    customers: UsageState;
    ticketsThisMonth: UsageState;
    storageMb: UsageState;
  };
}

interface UsageState {
  used: number;
  limit: number;
  percent: number;
  level: 'ok' | 'warning' | 'critical';
  over: boolean;
}

interface InvoiceRow {
  id: string;
  number: string;
  status: string;
  currency: string;
  subtotal: string;
  tax: string;
  total: string;
  issuedAt: string;
  dueAt: string;
  paidAt: string | null;
  periodStart: string;
  periodEnd: string;
}

const TABS = ['subscription', 'plans', 'invoices'] as const;
type Tab = (typeof TABS)[number];

const statusTone = (status: string): 'success' | 'warning' | 'danger' | 'neutral' =>
  status === 'active' || status === 'paid' ? 'success' : status === 'past_due' || status === 'open' ? 'warning' : status === 'canceled' || status === 'void' ? 'danger' : 'neutral';

/** Billing (docs/09-ui-spec.md §14): the plan, the usage against its limits, and the invoices. */
export function BillingPage(): React.ReactElement {
  const { t } = useTranslation('billing');
  const locale = useUiStore((state) => state.locale);
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const initial = (TABS.find((tab) => location.pathname.endsWith(`/${tab}`)) ?? 'subscription') as Tab;
  const [tab, setTab] = useState<Tab>(initial);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const subscription = useQuery({ queryKey: ['billing', 'subscription'], queryFn: () => apiGet<SubscriptionRow | null>('/billing/subscription') });
  const plans = useQuery({ queryKey: ['billing', 'plans'], queryFn: () => apiGet<PlanRow[]>('/billing/plans') });
  const invoices = useQuery({ queryKey: ['billing', 'invoices'], queryFn: () => apiGet<InvoiceRow[]>('/billing/invoices') });

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['billing'] });
  };
  const onError = (caught: unknown): void => {
    setError(caught instanceof ApiError ? (caught.code ?? caught.message) : t('errors.generic'));
    setNotice(null);
  };

  const subscribe = useMutation({
    mutationFn: (input: { planKey: string; cycle: 'monthly' | 'annual' }) => apiRequest<SubscriptionRow>('/billing/subscribe', { method: 'POST', body: input }),
    onSuccess: () => { setError(null); setNotice(t('notices.subscribed')); refresh(); },
    onError
  });
  const upgrade = useMutation({
    mutationFn: (planKey: string) => apiRequest<SubscriptionRow>('/billing/upgrade', { method: 'POST', body: { planKey } }),
    onSuccess: () => { setError(null); setNotice(t('notices.changed')); refresh(); },
    onError
  });
  const downgrade = useMutation({
    mutationFn: (planKey: string) => apiRequest<SubscriptionRow>('/billing/downgrade', { method: 'POST', body: { planKey } }),
    onSuccess: () => { setError(null); setNotice(t('notices.changed')); refresh(); },
    onError
  });
  const cancel = useMutation({
    mutationFn: () => apiRequest<SubscriptionRow>('/billing/cancel', { method: 'POST', body: { atPeriodEnd: true } }),
    onSuccess: () => { setError(null); setNotice(t('notices.canceled')); refresh(); },
    onError
  });
  const pay = useMutation({
    mutationFn: (invoiceId: string) =>
      apiRequest<{ simulated: true; message: string }>(`/billing/invoices/${invoiceId}/simulate-payment`, {
        method: 'POST',
        body: { idempotencyKey: `ui-${invoiceId}-${Date.now()}` }
      }),
    onSuccess: () => { setError(null); setNotice(t('notices.paid')); refresh(); },
    onError
  });

  const current = subscription.data ?? null;
  // docs/06 §3.2: three states, three sentences. A limit at 400% of the plan is not "approaching"
  // anything, and a banner that says 95% when the number is 12 of 3 is simply wrong.
  const limits = current
    ? ([
        [t('subscription.users'), current.usageState.users],
        [t('subscription.customers'), current.usageState.customers],
        [t('subscription.tickets'), current.usageState.ticketsThisMonth],
        [t('subscription.storage'), current.usageState.storageMb]
      ] as Array<[string, UsageState]>)
    : [];
  const overLimits = limits.filter(([, state]) => state.over).map(([label]) => label);
  const criticalLimits = limits.filter(([, state]) => state.level === 'critical' && !state.over).map(([label]) => label);
  const separator = locale === 'ar' ? '، ' : ', ';
  const money = (value: string, currency: string): string => `${value} ${currency}`;
  // The percentage and the 80/95 level come from the API (usageState), so the bar, the badge and
  // the gate that refuses a write all read one calculation (docs/06 §3.2).
  const usage = (label: string, state: UsageState): React.ReactElement => {
    const bar = state.level === 'critical' ? 'bg-danger' : state.level === 'warning' ? 'bg-warning' : 'bg-primary-400';
    return (
      <li key={label} className="py-2 text-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-ink">
            {label}
            {state.level !== 'ok' && (
              <Badge tone={state.level === 'critical' ? 'danger' : 'warning'}>
                {t(
                  state.over ? 'subscription.limitOver' : state.level === 'critical' ? 'subscription.limitReached' : 'subscription.limitWarning',
                  { percent: state.percent }
                )}
              </Badge>
            )}
          </span>
          <span className="text-ink-2">
            <Isolate>{`${state.used} / ${state.limit}`}</Isolate>
          </span>
        </div>
        <div className="mt-1 h-1.5 w-full rounded-full bg-surface-2">
          <div className={`h-1.5 rounded-full ${bar}`} style={{ width: `${state.percent}%` }} />
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">{t('title')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('subtitle')}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {TABS.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => {
              setTab(item);
              navigate(item === 'subscription' ? '/billing' : `/billing/${item}`);
            }}
            className={`rounded-md border px-3 py-1.5 text-sm ${
              tab === item ? 'border-primary-400 bg-surface-2 text-ink' : 'border-strong text-ink-2 hover:bg-surface-2'
            }`}
          >
            {t(`tabs.${item}`)}
          </button>
        ))}
        <span className="ms-auto rounded-md border border-warning bg-warning-soft px-3 py-1.5 text-xs text-warning">{t('simulationNotice')}</span>
      </div>

      {notice && <p className="rounded-md border border-subtle bg-surface-2 px-3 py-2 text-sm text-ink">{notice}</p>}
      {error && <p className="rounded-md border border-danger bg-danger-soft px-3 py-2 text-sm text-danger">{t(`errors.${error}`, t('errors.generic'))}</p>}
      {overLimits.length > 0 && (
        <p className="rounded-md border border-danger bg-danger-soft px-3 py-2 text-sm text-danger">
          {t('notices.limitExceeded', { limits: overLimits.join(separator) })}
        </p>
      )}
      {overLimits.length === 0 && criticalLimits.length > 0 && (
        <p className="rounded-md border border-warning bg-warning-soft px-3 py-2 text-sm text-warning">
          {t('notices.limitCritical', { limits: criticalLimits.join(separator) })}
        </p>
      )}

      {tab === 'subscription' && (
        <>
          {!current ? (
            <Card>
              <CardBody>
                <EmptyState title={t('subscription.empty')} body={t('subscription.emptyHint')} />
              </CardBody>
            </Card>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Card>
                  <CardBody>
                    <p className="text-xs text-ink-muted">{t('subscription.plan')}</p>
                    <p className="mt-1 text-2xl font-semibold text-ink">{t(`planNames.${current.plan.key}`, current.plan.name)}</p>
                    <p className="mt-1 text-xs text-ink-muted">
                      {current.billingCycle === 'monthly' ? t('subscription.monthly') : t('subscription.annual')}
                    </p>
                  </CardBody>
                </Card>
                <Card>
                  <CardBody>
                    <p className="text-xs text-ink-muted">{t('subscription.status')}</p>
                    <p className="mt-2">
                      <Badge tone={statusTone(current.status)}>{t(`status.${current.status}`, current.status)}</Badge>
                    </p>
                    <p className="mt-2 text-xs text-ink-muted">{current.cancelAtPeriodEnd ? t('subscription.endsAtPeriod') : t('subscription.renews')}</p>
                  </CardBody>
                </Card>
                <Card>
                  <CardBody>
                    <p className="text-xs text-ink-muted">{t('subscription.period')}</p>
                    <p className="mt-1 text-xs text-ink-muted">{t('subscription.periodFrom')}</p>
                    <p className="text-sm text-ink">
                      <Isolate dir="auto">{formatDate(current.currentPeriodStart, locale)}</Isolate>
                    </p>
                    <p className="mt-1 text-xs text-ink-muted">{t('subscription.periodTo')}</p>
                    <p className="text-sm text-ink">
                      <Isolate dir="auto">{formatDate(current.currentPeriodEnd, locale)}</Isolate>
                    </p>
                  </CardBody>
                </Card>
                <Card>
                  <CardBody>
                    <p className="text-xs text-ink-muted">{t('subscription.price')}</p>
                    <p className="mt-1 text-2xl font-semibold text-ink">
                      <Isolate>{money(current.billingCycle === 'monthly' ? current.plan.monthlyPrice : current.plan.annualPrice, current.plan.currency)}</Isolate>
                    </p>
                    <p className="mt-1 text-xs text-ink-muted">{current.billingCycle === 'monthly' ? t('subscription.perMonth') : t('subscription.perYear')}</p>
                  </CardBody>
                </Card>
              </div>

              <Card>
                <CardHeader title={t('subscription.usageTitle')} description={t('subscription.usageDescription')} />
                <CardBody>
                  <ul className="divide-y divide-subtle">
                    {usage(t('subscription.users'), current.usageState.users)}
                    {usage(t('subscription.customers'), current.usageState.customers)}
                    {usage(t('subscription.tickets'), current.usageState.ticketsThisMonth)}
                    {usage(t('subscription.storage'), current.usageState.storageMb)}
                  </ul>
                  {!current.cancelAtPeriodEnd && (
                    <button
                      type="button"
                      onClick={() => cancel.mutate()}
                      className="mt-3 rounded-md border border-strong px-3 py-1.5 text-sm text-ink-2 hover:bg-surface-2"
                    >
                      {t('subscription.cancel')}
                    </button>
                  )}
                </CardBody>
              </Card>
            </>
          )}
        </>
      )}

      {tab === 'plans' && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {(plans.data ?? []).map((plan) => {
            const isCurrent = current?.plan.key === plan.key;
            const higher = current ? plan.monthlyPrice > (current.billingCycle === 'monthly' ? current.plan.monthlyPrice : current.plan.annualPrice) : false;
            return (
              <Card key={plan.key}>
                <CardHeader title={t(`planNames.${plan.key}`, plan.name)} description={t(`planDescriptions.${plan.key}`, plan.description)} />
                <CardBody>
                  <p className="text-2xl font-semibold text-ink">
                    <Isolate>{money(plan.monthlyPrice, plan.currency)}</Isolate>
                  </p>
                  <p className="text-xs text-ink-muted">{t('plans.perMonth')}</p>
                  <ul className="mt-3 space-y-1 text-xs text-ink-2">
                    <li>{t('plans.users', { count: plan.maxUsers })}</li>
                    <li>{t('plans.customers', { count: plan.maxCustomers })}</li>
                    <li>{t('plans.tickets', { count: plan.maxTicketsPerMonth })}</li>
                    <li>{t('plans.storage', { count: plan.storageLimitMb })}</li>
                  </ul>
                  <div className="mt-3">
                    {isCurrent ? (
                      <Badge tone="primary">{t('plans.current')}</Badge>
                    ) : !current ? (
                      <button
                        type="button"
                        onClick={() => subscribe.mutate({ planKey: plan.key, cycle: 'monthly' })}
                        className="rounded-md border border-strong px-3 py-1.5 text-sm text-ink-2 hover:bg-surface-2"
                      >
                        {t('plans.choose')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => (higher ? upgrade.mutate(plan.key) : downgrade.mutate(plan.key))}
                        className="rounded-md border border-strong px-3 py-1.5 text-sm text-ink-2 hover:bg-surface-2"
                      >
                        {higher ? t('plans.upgrade') : t('plans.downgrade')}
                      </button>
                    )}
                  </div>
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}

      {tab === 'invoices' && (
        <Card>
          <CardHeader title={t('invoices.title')} description={t('invoices.description')} />
          <CardBody>
            {(invoices.data ?? []).length === 0 ? (
              <EmptyState title={t('invoices.empty')} body={t('invoices.emptyHint')} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs text-ink-muted">
                      <th className="py-2 text-start font-medium">{t('invoices.number')}</th>
                      <th className="py-2 text-start font-medium">{t('invoices.issued')}</th>
                      <th className="py-2 text-start font-medium">{t('invoices.total')}</th>
                      <th className="py-2 text-start font-medium">{t('invoices.status')}</th>
                      <th className="py-2 text-start font-medium">{t('invoices.action')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-subtle">
                    {(invoices.data ?? []).map((invoice) => (
                      <tr key={invoice.id}>
                        <td className="py-2 text-ink">
                          <Isolate dir="auto">{invoice.number}</Isolate>
                        </td>
                        <td className="py-2 text-ink-2">
                          <Isolate dir="auto">{formatDate(invoice.issuedAt, locale)}</Isolate>
                        </td>
                        <td className="py-2 text-ink-2">
                          <Isolate>{money(invoice.total, invoice.currency)}</Isolate>
                        </td>
                        <td className="py-2">
                          <Badge tone={statusTone(invoice.status)}>{t(`invoiceStatus.${invoice.status}`, invoice.status)}</Badge>
                        </td>
                        <td className="py-2">
                          <div className="flex items-center gap-3">
                            {invoice.status === 'open' ? (
                              <button
                                type="button"
                                onClick={() => pay.mutate(invoice.id)}
                                className="rounded-md border border-strong px-3 py-1.5 text-xs text-ink-2 hover:bg-surface-2"
                              >
                                {t('invoices.simulate')}
                              </button>
                            ) : (
                              <span className="text-xs text-ink-muted">{t('invoices.noAction')}</span>
                            )}
                            <a
                              className="text-xs text-primary-600 hover:underline"
                              href={`/api/v1/billing/invoices/${invoice.id}/pdf`}
                              download
                            >
                              {t('invoices.download')}
                            </a>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>
      )}
    </div>
  );
}
