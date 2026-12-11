/**
 * How close a limit is to being hit, in the one place both the screen and the API read it
 * (docs/06 §3.2): at 80% the owner is warned, at 95% it is critical, and past 100% the
 * organization is already over its plan and reads the "upgrade" message instead of a refusal
 * it cannot explain.
 */
export type UsageLevel = 'ok' | 'warning' | 'critical';

export interface UsageState {
  used: number;
  limit: number;
  /** Whole percent, capped at 100 for the bar; `over` says whether the cap hides a real excess. */
  percent: number;
  level: UsageLevel;
  over: boolean;
}

export const USAGE_WARNING_PERCENT = 80;
export const USAGE_CRITICAL_PERCENT = 95;

export function usageState(used: number, limit: number): UsageState {
  if (limit <= 0) return { used, limit, percent: 0, level: 'ok', over: false };
  const exact = (used / limit) * 100;
  const percent = Math.min(100, Math.round(exact));
  const level: UsageLevel = exact >= USAGE_CRITICAL_PERCENT ? 'critical' : exact >= USAGE_WARNING_PERCENT ? 'warning' : 'ok';
  return { used, limit, percent, level, over: used > limit };
}
