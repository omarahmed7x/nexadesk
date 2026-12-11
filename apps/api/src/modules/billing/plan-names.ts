/**
 * The plan names in Arabic, in one place because two things outside the plan table need them:
 * the invoice PDF (docs/06 §3.1.2) and the usage notice the bell shows (docs/06 §3.2). The
 * database keeps the plan's own English name; anything written into an Arabic sentence reads
 * from here so a notice never mixes "Growth" into Arabic text.
 */
export const PLAN_NAMES_AR: Record<string, string> = {
  starter: 'المبتدئ',
  growth: 'النمو',
  scale: 'التوسع',
  enterprise: 'المؤسسات'
};

export function planNameAr(key: string, fallback: string): string {
  return PLAN_NAMES_AR[key] ?? fallback;
}
