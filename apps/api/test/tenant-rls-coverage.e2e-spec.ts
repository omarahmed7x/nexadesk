import { PrismaClient } from '@prisma/client';

/**
 * docs/04-security.md and docs/12-rls-coverage.md say every tenant table is protected by row
 * level security, and that a new tenant table cannot quietly arrive without it (ISO-19).
 *
 * The registry in `tenant-models.ts` is checked against the Prisma schema by a unit test, but
 * nothing checked the database itself: a table could be created with `organization_id` and no
 * policy, and every test would still pass. This suite asks PostgreSQL. It is the same shape of
 * check that found the audit trail's missing REVOKE.
 */
describe('row level security coverage (e2e)', () => {
  const prisma = new PrismaClient();

  interface CoverageRow {
    table: string;
    enabled: boolean;
    forced: boolean;
    policies: number;
  }

  const coverage = (): Promise<CoverageRow[]> =>
    prisma.$queryRawUnsafe<CoverageRow[]>(`
      SELECT c.relname AS "table",
             c.relrowsecurity AS "enabled",
             c.relforcerowsecurity AS "forced",
             (SELECT count(*)::int FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS "policies"
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relkind = 'r'
        AND EXISTS (
          SELECT 1 FROM information_schema.columns col
          WHERE col.table_schema = 'public'
            AND col.table_name = c.relname
            AND col.column_name = 'organization_id'
        )
      ORDER BY c.relname
    `);

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('protects every table that carries an organization_id', async () => {
    const rows = await coverage();
    expect(rows.length).toBeGreaterThanOrEqual(40);

    const unprotected = rows.filter((row) => !row.enabled || !row.forced || row.policies < 1);
    expect(unprotected).toEqual([]);
  });

  it('keeps the platform tables outside the tenant policies, by design', async () => {
    const rows = await coverage();
    const names = rows.map((row) => row.table);
    // Platform administration reaches across tenants on purpose; it must not be scoped to one.
    expect(names).not.toContain('organizations');
    expect(names).not.toContain('users');
    expect(names).not.toContain('platform_settings');
    expect(names).not.toContain('subscription_plans');
  });
});
