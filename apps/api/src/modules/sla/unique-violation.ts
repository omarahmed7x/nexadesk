/** Prisma reports a duplicate key as P2002; the SLA writers use it to make a write idempotent. */
export function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';
}
