import { PrismaClient } from '@prisma/client';

/**
 * docs/04-security.md T-20 says the trail cannot be edited or deleted, and docs/12 says the
 * database grant keeps that true rather than code discipline. A claim like that is only worth
 * what a test proves, so this suite asks the database as the application role and then tries to
 * break the rule for real.
 *
 * It found a real hole the first time it ran: the default privileges on this database gave the
 * application role INSERT, SELECT, UPDATE and DELETE on every new table, so the narrower
 * `GRANT SELECT, INSERT` in the audit migration never took anything away. Migration
 * `20261211095000_append_only_grants` closes that; this suite keeps it closed.
 */
describe('append-only tables (e2e)', () => {
  const prisma = new PrismaClient();

  const rights = async (
    table: string
  ): Promise<{ canUpdate: boolean; canDelete: boolean; canSelect: boolean; canInsert: boolean }> => {
    const rows = await prisma.$queryRawUnsafe<
      Array<{ canUpdate: boolean; canDelete: boolean; canSelect: boolean; canInsert: boolean }>
    >(
      `SELECT has_table_privilege(current_user, '${table}', 'UPDATE') AS "canUpdate",
              has_table_privilege(current_user, '${table}', 'DELETE') AS "canDelete",
              has_table_privilege(current_user, '${table}', 'SELECT') AS "canSelect",
              has_table_privilege(current_user, '${table}', 'INSERT') AS "canInsert"`
    );
    const row = rows[0];
    if (!row) throw new Error(`no privilege answer for ${table}`);
    return row;
  };

  const denied = async (sql: string): Promise<void> => {
    try {
      await prisma.$executeRawUnsafe(sql);
    } catch (caught) {
      expect((caught as Error).message).toMatch(/permission denied/i);
      return;
    }
    throw new Error(`the application role was allowed to run: ${sql}`);
  };

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('runs as the application role, not as the owner', async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ current_user: string }>>(`SELECT current_user`);
    expect(rows[0]?.current_user).toBe('nexadesk_app');
  });

  it('holds only SELECT and INSERT on both audit trails', async () => {
    for (const table of ['audit_logs', 'platform_audit_logs']) {
      expect(await rights(table)).toEqual({ canUpdate: false, canDelete: false, canSelect: true, canInsert: true });
    }
  });

  it('carries a trigger on every trail, so the rule does not depend on the role name', async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ tgname: string }>>(
      `SELECT tgname FROM pg_trigger
       WHERE NOT tgisinternal
         AND tgrelid IN ('audit_logs'::regclass, 'platform_audit_logs'::regclass, 'platform_settings'::regclass)
       ORDER BY tgname`
    );
    expect(rows.map((row) => row.tgname)).toEqual([
      'audit_logs_append_only',
      'audit_logs_no_truncate',
      'platform_audit_logs_append_only',
      'platform_audit_logs_no_truncate',
      'platform_settings_no_delete'
    ]);
  });

  it('refuses to update or delete a tenant audit entry', async () => {
    await denied(`UPDATE audit_logs SET action = action`);
    await denied(`DELETE FROM audit_logs`);
  });

  it('refuses to update or delete a platform audit entry', async () => {
    await denied(`UPDATE platform_audit_logs SET action = action`);
    await denied(`DELETE FROM platform_audit_logs`);
  });

  it('keeps the settings row editable but not deletable', async () => {
    // Settings are meant to change; removing the one row is not. Only the privilege is asked
    // here: platform_settings carries no row level policy, so a live DELETE probe would really
    // delete the row the moment a future migration granted the right back.
    const granted = await rights('platform_settings');
    expect(granted.canDelete).toBe(false);
    expect(granted.canUpdate).toBe(true);
    expect(granted.canSelect).toBe(true);
  });

  it('gives the application no way to hard-delete an organization, a user or a ticket', async () => {
    // docs/03-database.md: deletion is a documented admin script, never an API path. Checked by
    // privilege rather than by a live DELETE, because organizations and users carry no row level
    // policy and a probe would really delete a row if the grant ever came back.
    for (const table of ['organizations', 'users', 'tickets']) {
      const granted = await rights(table);
      expect({ table, canDelete: granted.canDelete }).toEqual({ table, canDelete: false });
      // The application still has to work: these are ordinary writable tables.
      expect(granted.canUpdate).toBe(true);
      expect(granted.canSelect).toBe(true);
      expect(granted.canInsert).toBe(true);
    }
  });

  it('still allows reading the trails', async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ count: bigint }>>(`SELECT count(*)::bigint AS count FROM audit_logs`);
    expect(rows[0]?.count).toBeGreaterThanOrEqual(0n);
  });
});
