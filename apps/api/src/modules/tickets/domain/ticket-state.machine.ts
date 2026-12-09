import type { TenantPermission } from '@nexadesk/shared';

/**
 * The one place that decides which ticket status changes are legal. docs/06-business-rules.md
 * §1.2 is the source; the API refuses anything not listed here with
 * `TICKET_INVALID_TRANSITION` (409), and the UI reads the same table to decide which buttons
 * to show. A hidden button is never the reason a change is refused.
 */
export const TICKET_STATUSES = ['open', 'in_progress', 'pending', 'resolved', 'closed', 'reopened'] as const;

export type TicketStatus = (typeof TICKET_STATUSES)[number];

export interface TransitionRule {
  from: TicketStatus;
  to: TicketStatus;
  permission: TenantPermission;
  /** A public reply must exist on the ticket before it can be resolved. */
  requiresPublicReply?: boolean;
  /** Moving to `pending` records why the team is waiting. */
  requiresReason?: boolean;
}

export const TICKET_TRANSITIONS: readonly TransitionRule[] = [
  { from: 'open', to: 'in_progress', permission: 'tickets.update' },
  { from: 'open', to: 'pending', permission: 'tickets.update', requiresReason: true },
  { from: 'open', to: 'resolved', permission: 'tickets.resolve', requiresPublicReply: true },
  { from: 'open', to: 'closed', permission: 'tickets.close' },
  { from: 'in_progress', to: 'pending', permission: 'tickets.update', requiresReason: true },
  { from: 'in_progress', to: 'resolved', permission: 'tickets.resolve', requiresPublicReply: true },
  { from: 'in_progress', to: 'open', permission: 'tickets.update' },
  { from: 'pending', to: 'in_progress', permission: 'tickets.update' },
  { from: 'pending', to: 'resolved', permission: 'tickets.resolve', requiresPublicReply: true },
  { from: 'pending', to: 'closed', permission: 'tickets.close' },
  { from: 'resolved', to: 'closed', permission: 'tickets.close' },
  { from: 'resolved', to: 'reopened', permission: 'tickets.reopen' },
  { from: 'closed', to: 'reopened', permission: 'tickets.reopen' },
  { from: 'reopened', to: 'in_progress', permission: 'tickets.update' },
  { from: 'reopened', to: 'resolved', permission: 'tickets.resolve', requiresPublicReply: true }
] as const;

export interface TransitionContext {
  permissions: readonly string[];
  hasPublicReply: boolean;
  reason?: string | null;
}

export type TransitionCheck =
  | { ok: true; rule: TransitionRule }
  | { ok: false; code: 'TICKET_INVALID_TRANSITION' | 'FORBIDDEN' | 'TICKET_REASON_REQUIRED' | 'TICKET_PUBLIC_REPLY_REQUIRED'; message: string };

/** Every rule that starts at `status`, so a screen can show exactly the moves that are allowed. */
export function transitionsFrom(status: TicketStatus): readonly TransitionRule[] {
  return TICKET_TRANSITIONS.filter((rule) => rule.from === status);
}

export function checkTransition(from: TicketStatus, to: TicketStatus, context: TransitionContext): TransitionCheck {
  const rule = TICKET_TRANSITIONS.find((candidate) => candidate.from === from && candidate.to === to);
  if (!rule) {
    return {
      ok: false,
      code: 'TICKET_INVALID_TRANSITION',
      message: `A ticket cannot move from ${from} to ${to}`
    };
  }
  if (!context.permissions.includes(rule.permission)) {
    return { ok: false, code: 'FORBIDDEN', message: `Missing permission ${rule.permission}` };
  }
  if (rule.requiresPublicReply && !context.hasPublicReply) {
    return {
      ok: false,
      code: 'TICKET_PUBLIC_REPLY_REQUIRED',
      message: 'A ticket needs a public reply before it can be resolved'
    };
  }
  if (rule.requiresReason && !context.reason?.trim()) {
    return { ok: false, code: 'TICKET_REASON_REQUIRED', message: 'Waiting on someone needs a reason' };
  }
  return { ok: true, rule };
}
