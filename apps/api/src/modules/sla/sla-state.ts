/**
 * Turns two deadlines into the state a screen shows (docs/06-business-rules.md §2).
 *
 * Pure on purpose: the sweep, the ticket screen and the tests all read the same rule, and the
 * rule can be tested without a database or a clock.
 */

export type SlaState = 'ok' | 'at_risk' | 'breached' | 'met';
export type SlaBreachKind = 'first_response' | 'resolution';

export interface SlaTargets {
  firstResponseDueAt: Date;
  resolutionDueAt: Date;
  firstResponseAt: Date | null;
  resolvedAt: Date | null;
}

export interface SlaEvaluation {
  state: SlaState;
  /** The deadline that has already passed without being met, if any. */
  breach: SlaBreachKind | null;
  dueAt: Date | null;
  minutesOver: number;
  /** The next moment this row needs checking, or null when it is finished. */
  nextCheckAt: Date | null;
}

/** A target this close to its deadline is shown as at risk before it actually breaks. */
export const AT_RISK_MINUTES = 60;

const minutesBetween = (from: Date, to: Date): number => Math.floor((to.getTime() - from.getTime()) / 60000);

export function evaluateSla(targets: SlaTargets, now: Date, atRiskMinutes = AT_RISK_MINUTES): SlaEvaluation {
  const firstResponseMet = targets.firstResponseAt !== null;
  const resolved = targets.resolvedAt !== null;

  // A resolution closes both targets. Closing after the resolution deadline is still a breach:
  // the work finished late, and the breach log has to say so (docs/06 §2, SLA-T08/T09).
  if (resolved) {
    const lateBy = minutesBetween(targets.resolutionDueAt, targets.resolvedAt as Date);
    if (lateBy > 0) {
      return {
        state: 'breached',
        breach: 'resolution',
        dueAt: targets.resolutionDueAt,
        minutesOver: lateBy,
        nextCheckAt: null
      };
    }
    return { state: 'met', breach: null, dueAt: null, minutesOver: 0, nextCheckAt: null };
  }

  const missedFirstResponse = !firstResponseMet && now > targets.firstResponseDueAt;
  const missedResolution = now > targets.resolutionDueAt;

  if (missedResolution) {
    return {
      state: 'breached',
      breach: 'resolution',
      dueAt: targets.resolutionDueAt,
      minutesOver: minutesBetween(targets.resolutionDueAt, now),
      nextCheckAt: null
    };
  }
  if (missedFirstResponse) {
    return {
      state: 'breached',
      breach: 'first_response',
      dueAt: targets.firstResponseDueAt,
      minutesOver: minutesBetween(targets.firstResponseDueAt, now),
      // The ticket is already late, so the only remaining deadline is the resolution one.
      nextCheckAt: targets.resolutionDueAt
    };
  }

  const nextDeadline = !firstResponseMet ? targets.firstResponseDueAt : targets.resolutionDueAt;
  const minutesLeft = minutesBetween(now, nextDeadline);
  return {
    state: minutesLeft <= atRiskMinutes ? 'at_risk' : 'ok',
    breach: null,
    dueAt: nextDeadline,
    minutesOver: 0,
    nextCheckAt: nextDeadline
  };
}
