import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { apiGet, apiRequest, ApiError } from '@/lib/api';
import { useSession } from '@/features/auth/session';
import type { RoleRow } from '@/features/users/users-page';

interface PermissionRow {
  key: string;
  resource: string;
  action: string;
  description: string | null;
}

const inputClass =
  'h-8 w-full rounded-md border border-strong bg-surface-2 px-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-primary-400 focus:bg-surface focus:outline-none';

export function RolesPage(): React.ReactElement {
  const { t } = useTranslation('roles');
  const { can } = useSession();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<RoleRow | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [permissionKeys, setPermissionKeys] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const roles = useQuery({ queryKey: ['roles'], queryFn: () => apiGet<RoleRow[]>('/roles') });
  const catalogue = useQuery({
    queryKey: ['permissions'],
    queryFn: () => apiGet<PermissionRow[]>('/roles/permissions'),
    enabled: can('permissions.view')
  });

  const grouped = useMemo(() => {
    const map = new Map<string, PermissionRow[]>();
    for (const permission of catalogue.data ?? []) {
      map.set(permission.resource, [...(map.get(permission.resource) ?? []), permission]);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [catalogue.data]);

  const createRole = useMutation({
    mutationFn: () =>
      apiRequest('/roles', { method: 'POST', body: { name, ...(description.trim() ? { description } : {}), permissionKeys } }),
    onSuccess: () => {
      setError(null);
      setNotice(t('notices.created', { name }));
      setName('');
      setDescription('');
      setPermissionKeys([]);
      void queryClient.invalidateQueries({ queryKey: ['roles'] });
    },
    onError: (caught) =>
      setError(caught instanceof ApiError && caught.code === 'ROLE_KEY_TAKEN' ? t('errors.nameTaken') : t('errors.unexpected'))
  });

  const toggle = (key: string): void =>
    setPermissionKeys((current) => (current.includes(key) ? current.filter((entry) => entry !== key) : [...current, key]));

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

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <Card>
          <CardHeader title={t('list.title')} description={t('list.body')} />
          {roles.isLoading ? (
            <CardBody>
              <p className="text-sm text-ink-muted">{t('loading')}</p>
            </CardBody>
          ) : (
            <ul className="divide-y divide-subtle">
              {(roles.data ?? []).map((role) => (
                <li key={role.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-ink">{t(`roleNames.${role.key}`, role.name)}</span>
                    <Badge tone={role.isSystem ? 'info' : 'neutral'}>{role.isSystem ? t('system') : t('custom')}</Badge>
                    <Badge tone="neutral">{t('members', { count: role.memberCount })}</Badge>
                    <Badge tone="neutral">{t('permissions', { count: role.permissionKeys.length })}</Badge>
                    <Button variant="ghost" size="sm" className="ms-auto" onClick={() => setSelected(role)}>
                      {t('view')}
                    </Button>
                  </div>
                  {role.description && <p className="mt-1 text-xs text-ink-muted">{role.description}</p>}
                  {!role.isEditable && (
                    <p className="mt-1 flex items-center gap-1 text-xs text-ink-muted">
                      <Lock className="size-3" /> {t('locked')}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader
            title={selected ? t(`roleNames.${selected.key}`, selected.name) : t('detail.title')}
            description={selected ? t('detail.body') : t('detail.pick')}
          />
          <CardBody>
            {!selected ? (
              <p className="text-sm text-ink-muted">{t('detail.empty')}</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {selected.permissionKeys.map((key) => (
                  <Badge key={key} tone="neutral">
                    {t(`permissionLabels.${key}`, key)}
                  </Badge>
                ))}
              </div>
            )}
          </CardBody>
        </Card>
      </div>

      {can('roles.create') && (
        <Card>
          <CardHeader title={t('create.title')} description={t('create.body')} />
          <CardBody>
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (name.trim().length >= 2) createRole.mutate();
              }}
            >
              <div className="grid gap-2 sm:grid-cols-2">
                <label>
                  <span className="mb-1 block text-xs font-medium text-ink-2">{t('create.name')}</span>
                  <input value={name} onChange={(event) => setName(event.target.value)} className={inputClass} required />
                </label>
                <label>
                  <span className="mb-1 block text-xs font-medium text-ink-2">{t('create.description')}</span>
                  <input value={description} onChange={(event) => setDescription(event.target.value)} className={inputClass} />
                </label>
              </div>

              <div className="max-h-64 space-y-2 overflow-y-auto rounded-md border border-subtle p-2">
                {grouped.map(([resource, permissions]) => (
                  <div key={resource}>
                    <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{t(`resourceLabels.${resource}`, resource)}</p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {permissions.map((permission) => (
                        <label
                          key={permission.key}
                          className="flex cursor-pointer items-center gap-1.5 rounded-md border border-subtle px-2 py-1 text-xs text-ink-2 hover:bg-surface-2"
                        >
                          <input
                            type="checkbox"
                            checked={permissionKeys.includes(permission.key)}
                            onChange={() => toggle(permission.key)}
                          />
                          {t(`permissionLabels.${permission.key}`, permission.key)}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <Button type="submit" variant="primary" size="sm" className="gap-1.5" disabled={createRole.isPending}>
                  <ShieldCheck className="size-4" />
                  {t('create.submit')}
                </Button>
                <span className="text-xs text-ink-muted">{t('create.selected', { count: permissionKeys.length })}</span>
              </div>
            </form>
          </CardBody>
        </Card>
      )}
    </div>
  );
}
