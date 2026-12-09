import { checkTransition, transitionsFrom, TICKET_STATUSES } from './ticket-state.machine';

const allPermissions = [
  'tickets.update',
  'tickets.resolve',
  'tickets.close',
  'tickets.reopen'
] as const;

describe('ticket state machine', () => {
  it('follows the documented lifecycle and nothing else', () => {
    expect(TICKET_STATUSES).toEqual(['open', 'in_progress', 'pending', 'resolved', 'closed', 'reopened']);
    expect(checkTransition('open', 'in_progress', { permissions: allPermissions, hasPublicReply: false }).ok).toBe(true);
    expect(checkTransition('in_progress', 'resolved', { permissions: allPermissions, hasPublicReply: true }).ok).toBe(true);
    expect(checkTransition('resolved', 'closed', { permissions: allPermissions, hasPublicReply: true }).ok).toBe(true);
    expect(checkTransition('closed', 'reopened', { permissions: allPermissions, hasPublicReply: true }).ok).toBe(true);
  });

  it('refuses a closed ticket going straight back to in_progress', () => {
    const result = checkTransition('closed', 'in_progress', { permissions: allPermissions, hasPublicReply: true });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('TICKET_INVALID_TRANSITION');
  });

  it('refuses a transition the caller has no permission for', () => {
    const result = checkTransition('resolved', 'reopened', { permissions: ['tickets.update'], hasPublicReply: true });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('FORBIDDEN');
  });

  it('needs a public reply before resolving', () => {
    const result = checkTransition('open', 'resolved', { permissions: allPermissions, hasPublicReply: false });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('TICKET_PUBLIC_REPLY_REQUIRED');
  });

  it('needs a reason before waiting on someone', () => {
    const result = checkTransition('open', 'pending', { permissions: allPermissions, hasPublicReply: false });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('TICKET_REASON_REQUIRED');
    expect(checkTransition('open', 'pending', { permissions: allPermissions, hasPublicReply: false, reason: 'Waiting on the customer' }).ok).toBe(true);
  });

  it('lists the moves a screen may offer from each status', () => {
    expect(transitionsFrom('open').map((rule) => rule.to)).toEqual(['in_progress', 'pending', 'resolved', 'closed']);
    expect(transitionsFrom('reopened').map((rule) => rule.to)).toEqual(['in_progress', 'resolved']);
  });
});
