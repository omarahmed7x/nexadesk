import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History, Mail, UserPlus, Users as UsersIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { apiGet, apiRequest, ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { Isolate } from '@/components/ui/isolate';
import { useUiStore } from '@/stores/ui.store';
import { useSession } from '@/features/auth/session';

export interface MemberActivityRow {
  id: string;
  at: string;
  source: 'audit' | 'ticket';
  action: string;
  entityType: string;
  entityId: string | null;
  detail: string | null;
  ticketNumber: string | null;
  ticketSubject: string | null;
}

export interface MemberRow {
  membershipId: string;
  userId: string;
  fullName: string;
  email: string;
  status: string;
  roleId: string;
  roleKey: string;
  joinedAt: string | null;
  lastLoginAt: string | null;
}

export interface RoleRow {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  isEditable: boolean;
  permissionKeys: string[];
  memberCount: number;
}

interface InvitationRow {
  id: string;
  email: string;
  roleKey: string;
  status: string;
  expiresAt: string;
  createdAt: string;
}

const selectClass =
  'h-8 rounded-md border border-strong bg-surface-2 px-2 text-sm text-ink focus:border-primary-400 focus:outline-none';
const inputClass =
  'h-8 w-full rounded-md border border-strong bg-surface-2 px-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-primary-400 focus:bg-surface focus:outline-none';

export function UsersPage(): React.ReactElement {
  const { t } = useTranslation('users');
  const locale = useUiStore((state) => state.locale);
  const { can, user } = useSession();
  const queryClient = useQueryClient();
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRoleId, setInviteRoleId] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const members = useQuery({ queryKey: ['users'], queryFn: () => apiGet<MemberRow[]>('/users') });
  const [activityFor, setActivityFor] = useState<string | null>(null);
  const activity = useQuery({
    queryKey: ['member-activity', activityFor],
    queryFn: () => apiGet<MemberActivityRow[]>(`/users/${activityFor}/activity`),
    enabled: Boolean(activityFor)
  });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => apiGet<RoleRow[]>('/roles') });
  const invitations = useQuery({
    queryKey: ['invitations'],
    queryFn: () => apiGet<InvitationRow[]>('/invitations'),
    enabled: can('users.invite')
  });

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['users'] });
    void queryClient.invalidateQueries({ queryKey: ['invitations'] });
    void queryClient.invalidateQueries({ queryKey: ['roles'] });
  };

  const describe = (caught: unknown): string => {
    if (caught instanceof ApiError) {
      if (caught.code === 'ALREADY_MEMBER') return t('errors.alreadyMember');
      if (caught.code === 'CANNOT_CHANGE_OWN_ROLE') return t('errors.ownRole');
      if (caught.code === 'CANNOT_SUSPEND_SELF') return t('errors.ownStatus');
      if (caught.code === 'LAST_OWNER') return t('errors.lastOwner');
      return caught.message;
    }
    return t('errors.unexpected');
  };

  const changeRole = useMutation({
    mutationFn: (input: { membershipId: string; roleId: string }) =>
      apiRequest(`/users/${input.membershipId}/role`, { method: 'PATCH', body: { roleId: input.roleId } }),
    onSuccess: () => {
      setError(null);
      setNotice(t('notices.roleChanged'));
      invalidate();
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const changeStatus = useMutation({
    mutationFn: (input: { membershipId: string; status: 'active' | 'suspended' }) =>
      apiRequest(`/users/${input.membershipId}/status`, { method: 'PATCH', body: { status: input.status } }),
    onSuccess: () => {
      setError(null);
      setNotice(t('notices.statusChanged'));
      invalidate();
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const invite = useMutation({
    mutationFn: () => apiRequest('/invitations', { method: 'POST', body: { email: inviteEmail, roleId: inviteRoleId } }),
    onSuccess: () => {
      setError(null);
      setNotice(t('notices.invited', { email: inviteEmail }));
      setInviteEmail('');
      invalidate();
    },
    onError: (caught) => {
      setNotice(null);
      setError(describe(caught));
    }
  });

  const revoke = useMutation({
    mutationFn: (id: string) => apiRequest(`/invitations/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setNotice(t('notices.revoked'));
      invalidate();
    },
    onError: (caught) => setError(describe(caught))
  });

  const roleOptions = roles.data ?? [];
  const defaultRole = roleOptions.find((role) => role.key === 'agent') ?? roleOptions[0];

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
        <CardHeader title={t('members.title')} description={t('members.count', { count: members.data?.length ?? 0 })} />
        {members.isLoading ? (
          <CardBody>
            <p className="text-sm text-ink-muted">{t('loading')}</p>
          </CardBody>
        ) : !members.data || members.data.length === 0 ? (
          <EmptyState icon={<UsersIcon className="size-5" />} title={t('members.empty')} body={t('members.emptyBody')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-start text-sm">
              <thead className="bg-surface-2 text-xs uppercase tracking-wide text-ink-muted">
                <tr>
                  <th className="px-4 py-2 text-start font-medium">{t('members.columns.name')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('members.columns.role')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('members.columns.status')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('members.columns.joined')}</th>
                  <th className="px-4 py-2 text-start font-medium">{t('members.columns.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {members.data.map((member) => {
                  const isSelf = member.userId === user?.id;
                  const open = activityFor === member.membershipId;
                  return (
                    <Fragment key={member.membershipId}>
                    <tr>
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-ink">
                          {member.fullName}
                          {isSelf && <span className="ms-1.5 text-xs text-ink-muted">({t('members.you')})</span>}
                        </p>
                        <p className="text-xs text-ink-muted">{member.email}</p>
                      </td>
                      <td className="px-4 py-2.5">
                        {can('users.role.assign') && !isSelf ? (
                          <select
                            className={selectClass}
                            value={member.roleId}
                            onChange={(event) => changeRole.mutate({ membershipId: member.membershipId, roleId: event.target.value })}
                          >
                            {roleOptions.map((role) => (
                              <option key={role.id} value={role.id}>
                                {t(`roles:roleNames.${role.key}`, role.name)}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <Badge tone="primary">{member.roleKey}</Badge>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge tone={member.status === 'active' ? 'success' : 'warning'}>
                          {member.status === 'active' ? t('status.active') : t('status.suspended')}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-ink-muted">
                        {member.joinedAt ? <Isolate dir="auto">{formatDate(member.joinedAt, locale)}</Isolate> : '—'}
                      </td>
                      <td className="px-4 py-2.5">
                        {can('users.deactivate') && !isSelf && (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={changeStatus.isPending}
                            onClick={() =>
                              changeStatus.mutate({
                                membershipId: member.membershipId,
                                status: member.status === 'active' ? 'suspended' : 'active'
                              })
                            }
                          >
                            {member.status === 'active' ? t('members.suspend') : t('members.activate')}
                          </Button>
                        )}
                        {can('users.activity.view') && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="gap-1.5"
                            aria-expanded={open}
                            onClick={() => setActivityFor(open ? null : member.membershipId)}
                          >
                            <History className="size-4" aria-hidden="true" />
                            {open ? t('activity.hide') : t('activity.show')}
                          </Button>
                        )}
                      </td>
                    </tr>
                    {open && (
                      <tr>
                        <td colSpan={5} className="bg-surface-2 px-4 py-3">
                          {activity.isLoading ? (
                            <p className="text-sm text-ink-muted">{t('loading')}</p>
                          ) : (activity.data ?? []).length === 0 ? (
                            <p className="text-sm text-ink-muted">{t('activity.empty')}</p>
                          ) : (
                            <ul className="space-y-1.5">
                              {(activity.data ?? []).map((event) => (
                                <li key={event.id} className="flex flex-wrap items-baseline gap-2 text-sm">
                                  <span className="text-xs text-ink-muted">
                                    <Isolate dir="auto">{formatDate(event.at, locale)}</Isolate>
                                  </span>
                                  <Badge tone={event.source === 'audit' ? 'neutral' : 'primary'}>
                                    {t(`activity.source.${event.source}`)}
                                  </Badge>
                                  <span className="text-ink-2">
                                    {t(`activity.actions.${event.action.replace(/\./g, '_')}`, event.action)}
                                  </span>
                                  {event.ticketNumber && (
                                    <span className="text-xs text-ink-muted" dir="ltr">
                                      <Isolate>{event.ticketNumber}</Isolate>
                                    </span>
                                  )}
                                  {event.detail && (
                                    <span className="text-xs text-ink-muted">
                                      <Isolate dir="ltr">{event.detail}</Isolate>
                                    </span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {can('users.invite') && (
        <Card>
          <CardHeader title={t('invite.title')} description={t('invite.body')} />
          <CardBody>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (inviteEmail.trim() && inviteRoleId) invite.mutate();
              }}
            >
              <label className="min-w-[220px] flex-1">
                <span className="mb-1 block text-xs font-medium text-ink-2">{t('invite.email')}</span>
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(event) => setInviteEmail(event.target.value)}
                  className={inputClass}
                  placeholder="name@company.com"
                />
              </label>
              <label>
                <span className="mb-1 block text-xs font-medium text-ink-2">{t('invite.role')}</span>
                <select
                  className={selectClass}
                  value={inviteRoleId || defaultRole?.id || ''}
                  onChange={(event) => setInviteRoleId(event.target.value)}
                >
                  {roleOptions.map((role) => (
                    <option key={role.id} value={role.id}>
                      {t(`roles:roleNames.${role.key}`, role.name)}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                className="gap-1.5"
                disabled={invite.isPending || !inviteEmail.trim()}
              >
                <UserPlus className="size-4" />
                {t('invite.submit')}
              </Button>
            </form>

            <div className="mt-4">
              <h3 className="text-sm font-medium text-ink">{t('invite.pending')}</h3>
              {!invitations.data || invitations.data.length === 0 ? (
                <p className="mt-1 text-sm text-ink-muted">{t('invite.noPending')}</p>
              ) : (
                <ul className="mt-2 divide-y divide-subtle">
                  {invitations.data.map((invitation) => (
                    <li key={invitation.id} className="flex flex-wrap items-center gap-2 py-2">
                      <Mail className="size-4 text-ink-muted" aria-hidden="true" />
                      <span className="flex-1 text-sm text-ink">{invitation.email}</span>
                      <Badge tone="neutral">{invitation.roleKey}</Badge>
                      <span className="text-xs text-ink-muted"><Isolate dir="auto">{formatDate(invitation.expiresAt, locale)}</Isolate></span>
                      <Button variant="ghost" size="sm" onClick={() => revoke.mutate(invitation.id)} disabled={revoke.isPending}>
                        {t('invite.revoke')}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </CardBody>
        </Card>
      )}
    </div>
  );
}
