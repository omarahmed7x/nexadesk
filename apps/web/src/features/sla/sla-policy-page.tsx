import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { apiGet, apiRequest, ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useUiStore } from '@/stores/ui.store';
import { readableMinutes } from './sla-policies-page';

interface SlaPolicyRow {
  id: string;
  name: string;
  priority: string;
  firstResponseMinutes: number;
  resolutionMinutes: number;
  pauseOnPending: boolean;
  isActive: boolean;
  isDefault: boolean;
}

interface Window {
  startMinute: number;
  endMinute: number;
}

interface BusinessHoursView {
  name: string;
  timezone: string;
  weeklySchedule: Record<string, Window[]>;
  isDefault: boolean;
}

interface HolidayRow {
  id: string;
  date: string;
  name: string;
  isRecurringAnnual: boolean;
}

const inputClass =
  'h-8 w-full rounded-md border border-strong bg-surface-2 px-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-primary-400 focus:bg-surface focus:outline-none';

const DAYS = ['0', '1', '2', '3', '4', '5', '6'] as const;

/**
 * An end of 1440 means "to the end of the day", which a time input cannot show; it renders as
 * 23:59 and the stored value stays 1440 unless the field is edited.
 */
const toTime = (minute: number): string => {
  const capped = Math.min(minute, 1439);
  return `${String(Math.floor(capped / 60)).padStart(2, '0')}:${String(capped % 60).padStart(2, '0')}`;
};
const toMinute = (time: string): number => {
  const [hours, minutes] = time.split(':').map(Number) as [number, number];
  return hours * 60 + minutes;
};

export function SlaPolicyPage(): React.ReactElement {
  const { t } = useTranslation('sla');
  const { id = '' } = useParams();
  const locale = useUiStore((state) => state.locale);
  const queryClient = useQueryClient();

  const policy = useQuery({ queryKey: ['sla', 'policy', id], queryFn: () => apiGet<SlaPolicyRow>(`/sla/policies/${id}`) });
  const hours = useQuery({
    queryKey: ['sla', 'business-hours', id],
    queryFn: () => apiGet<BusinessHoursView>(`/sla/policies/${id}/business-hours`)
  });
  const holidays = useQuery({
    queryKey: ['sla', 'holidays', id],
    queryFn: () => apiGet<HolidayRow[]>(`/sla/policies/${id}/holidays`)
  });

  const [name, setName] = useState('');
  const [firstResponse, setFirstResponse] = useState(60);
  const [resolution, setResolution] = useState(240);
  const [pauseOnPending, setPauseOnPending] = useState(true);
  const [isActive, setIsActive] = useState(true);
  const [schedule, setSchedule] = useState<Record<string, Window[]>>({});
  const [timezone, setTimezone] = useState('Africa/Cairo');
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayName, setHolidayName] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!policy.data) return;
    setName(policy.data.name);
    setFirstResponse(policy.data.firstResponseMinutes);
    setResolution(policy.data.resolutionMinutes);
    setPauseOnPending(policy.data.pauseOnPending);
    setIsActive(policy.data.isActive);
  }, [policy.data]);

  useEffect(() => {
    if (!hours.data) return;
    setSchedule(hours.data.weeklySchedule ?? {});
    setTimezone(hours.data.timezone);
  }, [hours.data]);

  const describe = (caught: unknown): string => {
    if (caught instanceof ApiError) return caught.code === 'SLA_POLICY_NOT_FOUND' ? t('errors.notFound') : t('errors.unexpected');
    return t('errors.unexpected');
  };

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['sla'] });
  };

  const saveTargets = useMutation({
    mutationFn: () =>
      apiRequest<SlaPolicyRow>(`/sla/policies/${id}`, {
        method: 'PATCH',
        body: { name, firstResponseMinutes: firstResponse, resolutionMinutes: resolution, pauseOnPending, isActive }
      }),
    onSuccess: () => {
      setError(null);
      setNotice(t('notices.targetsSaved'));
      refresh();
    },
    onError: (caught) => setError(describe(caught))
  });

  const saveCalendar = useMutation({
    mutationFn: () =>
      apiRequest<BusinessHoursView>(`/sla/policies/${id}/business-hours`, {
        method: 'PUT',
        body: { name: hours.data?.name ?? 'Business hours', timezone, weeklySchedule: schedule, isDefault: true }
      }),
    onSuccess: () => {
      setError(null);
      setNotice(t('notices.calendarSaved'));
      refresh();
    },
    onError: (caught) => setError(describe(caught))
  });

  const addHoliday = useMutation({
    mutationFn: () =>
      apiRequest<HolidayRow>(`/sla/policies/${id}/holidays`, {
        method: 'POST',
        body: { date: holidayDate, name: holidayName, isRecurringAnnual: false }
      }),
    onSuccess: () => {
      setError(null);
      setNotice(t('notices.holidayAdded'));
      setHolidayDate('');
      setHolidayName('');
      refresh();
    },
    onError: (caught) => setError(describe(caught))
  });

  const removeHoliday = useMutation({
    mutationFn: (holidayId: string) =>
      apiRequest<{ removed: true }>(`/sla/policies/${id}/holidays/${holidayId}`, { method: 'DELETE' }),
    onSuccess: () => {
      setError(null);
      setNotice(t('notices.holidayRemoved'));
      refresh();
    },
    onError: (caught) => setError(describe(caught))
  });

  const windowsFor = (day: string): Window[] => schedule[day] ?? [];

  const setDay = (day: string, open: boolean): void => {
    setSchedule((current) => {
      const next = { ...current };
      if (open) next[day] = windowsFor(day).length > 0 ? windowsFor(day) : [{ startMinute: 540, endMinute: 1020 }];
      else delete next[day];
      return next;
    });
  };

  const setWindow = (day: string, index: number, patch: Partial<Window>): void => {
    setSchedule((current) => {
      const windows = [...(current[day] ?? [])];
      const existing = windows[index];
      if (!existing) return current;
      windows[index] = { ...existing, ...patch };
      return { ...current, [day]: windows };
    });
  };

  if (policy.isError) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-danger">{t('errors.notFound')}</p>
        <Link to="/sla" className="text-sm text-primary-600 hover:underline">
          {t('backToPolicies')}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Link to="/sla" className="inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
        {t('backToPolicies')}
      </Link>

      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold text-ink">{policy.data?.name ?? '…'}</h1>
        {policy.data?.isDefault && <Badge tone="neutral">{t('policies.isDefault')}</Badge>}
      </div>

      {notice && <p className="rounded-md bg-success-soft px-3 py-2 text-sm text-success">{notice}</p>}
      {error && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <Card>
        <CardHeader title={t('editor.targetsTitle')} description={t('editor.targetsWarning')} />
        <CardBody>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="mb-1 block text-xs text-ink-muted">{t('editor.name')}</span>
              <input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-xs text-ink-muted">{t('editor.firstResponse')}</span>
              <input
                type="number"
                min={1}
                className={inputClass}
                value={firstResponse}
                onChange={(event) => setFirstResponse(Number(event.target.value))}
              />
              <span className="mt-1 block text-xs text-ink-muted">{readableMinutes(firstResponse, t)}</span>
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-xs text-ink-muted">{t('editor.resolution')}</span>
              <input
                type="number"
                min={1}
                className={inputClass}
                value={resolution}
                onChange={(event) => setResolution(Number(event.target.value))}
              />
              <span className="mt-1 block text-xs text-ink-muted">{readableMinutes(resolution, t)}</span>
            </label>
            <div className="flex flex-col gap-2 pt-5 text-sm">
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={pauseOnPending} onChange={(event) => setPauseOnPending(event.target.checked)} />
                <span className="text-ink-2">{t('editor.pauseOnPending')}</span>
              </label>
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={isActive} onChange={(event) => setIsActive(event.target.checked)} />
                <span className="text-ink-2">{t('editor.isActive')}</span>
              </label>
            </div>
          </div>
          <div className="mt-3 flex justify-end">
            <Button onClick={() => saveTargets.mutate()} disabled={saveTargets.isPending}>
              {t('editor.save')}
            </Button>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('editor.calendarTitle')} description={t('editor.calendarWarning')} />
        <CardBody>
          <label className="block max-w-xs text-sm">
            <span className="mb-1 block text-xs text-ink-muted">{t('editor.timezone')}</span>
            <input className={inputClass} value={timezone} onChange={(event) => setTimezone(event.target.value)} />
          </label>
          <ul className="mt-3 divide-y divide-subtle">
            {DAYS.map((day) => {
              const windows = windowsFor(day);
              const open = windows.length > 0;
              return (
                <li key={day} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="w-24 text-sm text-ink">{t(`days.${day}`)}</span>
                  <label className="inline-flex items-center gap-2 text-sm text-ink-2">
                    <input type="checkbox" checked={open} onChange={(event) => setDay(day, event.target.checked)} />
                    {open ? t('editor.open') : t('editor.closed')}
                  </label>
                  {windows.map((window, index) => (
                    <span key={index} className="inline-flex items-center gap-2">
                      <input
                        type="time"
                        className={`${inputClass} w-28`}
                        value={toTime(window.startMinute)}
                        onChange={(event) => setWindow(day, index, { startMinute: toMinute(event.target.value) })}
                      />
                      <span className="text-ink-muted">—</span>
                      <input
                        type="time"
                        className={`${inputClass} w-28`}
                        value={toTime(window.endMinute)}
                        onChange={(event) => setWindow(day, index, { endMinute: toMinute(event.target.value) })}
                      />
                    </span>
                  ))}
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex justify-end">
            <Button onClick={() => saveCalendar.mutate()} disabled={saveCalendar.isPending}>
              {t('editor.saveCalendar')}
            </Button>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('editor.holidaysTitle')} description={t('editor.holidaysDescription')} />
        <CardBody>
          <div className="flex flex-wrap items-end gap-2">
            <label className="block text-sm">
              <span className="mb-1 block text-xs text-ink-muted">{t('editor.holidayDate')}</span>
              <input
                type="date"
                className={`${inputClass} w-40`}
                value={holidayDate}
                onChange={(event) => setHolidayDate(event.target.value)}
              />
            </label>
            <label className="block flex-1 text-sm">
              <span className="mb-1 block text-xs text-ink-muted">{t('editor.holidayName')}</span>
              <input className={inputClass} value={holidayName} onChange={(event) => setHolidayName(event.target.value)} />
            </label>
            <Button
              onClick={() => addHoliday.mutate()}
              disabled={addHoliday.isPending || holidayDate === '' || holidayName.trim() === ''}
            >
              {t('editor.addHoliday')}
            </Button>
          </div>
          {holidays.data && holidays.data.length > 0 ? (
            <ul className="mt-3 divide-y divide-subtle">
              {holidays.data.map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="text-ink">
                    <Isolate dir="auto">{formatDate(row.date, locale)}</Isolate>
                    <span className="ms-2 text-ink-2">{row.name}</span>
                  </span>
                  <Button variant="ghost" onClick={() => removeHoliday.mutate(row.id)}>
                    {t('editor.removeHoliday')}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-ink-muted">{t('editor.noHolidays')}</p>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
